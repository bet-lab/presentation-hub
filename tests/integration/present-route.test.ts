import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LiveListJson } from '../../src/slices/stage-build/index.server.ts';
import { copyExampleContent, HUB, tempDir } from '../helpers/build.ts';
import { builderBarrier } from '../helpers/builder-barrier.ts';
import { contentRepo } from '../helpers/content-repo.ts';
import { startHub, type Hub } from '../helpers/hub.ts';

// 발표 주소(/decks/<id>/present). 지금 세대의 플레이어 문서에 <base href="/g/<세대>/"> 와 부트 값(#ph-boot)을 넣어 낸다.
// 덱 id 꼴이 아니거나 없는 덱은 404, 읽지 못한 덱은 오류를 실은 같은 문서, 세대가 없으면 503 과 빌드 오류를 적은 글이다.
// 덱 카드의 문서(/decks/<id>/card)는 같은 문서를 캡처 모드로 낸다.

const BOOT = /<script type="application\/json" id="ph-boot">([\s\S]*?)<\/script>/;
/** JS 글에서는 줄바꿈인 두 글자(U+2028, U+2029) */
const LINE_BREAKS = String.fromCharCode(0x2028, 0x2029);
/** 덱 제목에 넣어 부트 값이 스크립트 요소를 깨고 나가지 않는지 본다 */
const SNEAKY_TITLE = `</script><script>alert(1)</script><!-- ${LINE_BREAKS} & >`;
/** 부트 값의 글에 그대로 있으면 안 되는 글자 */
const RAW_DANGER = new RegExp(`[<>&${LINE_BREAKS}]`);

let content: { root: string; cleanup(): Promise<void> };
let cache: { dir: string; cleanup(): Promise<void> };
let hub: Hub;

beforeAll(async () => {
	content = await copyExampleContent();
	cache = await tempDir('ph-present-');
	const demo = JSON.parse(await readFile(join(content.root, 'decks/demo/deck.json'), 'utf8'));
	await mkdir(join(content.root, 'decks/sneaky'));
	await writeFile(join(content.root, 'decks/sneaky/deck.json'), JSON.stringify({ ...demo, id: 'sneaky', title: SNEAKY_TITLE }));
	await mkdir(join(content.root, 'decks/missing-theme'));
	await writeFile(join(content.root, 'decks/missing-theme/deck.json'), JSON.stringify({ ...demo, id: 'missing-theme', theme: 'absent' }));
	await mkdir(join(content.root, 'decks/broken'));
	await writeFile(join(content.root, 'decks/broken/deck.json'), '{ "v": 1, ');
	for (const path of ['content/themes/plain', 'themes-rejected/at-import']) {
		await cp(join(HUB, 'tests/fixtures', path), join(content.root, 'themes', basename(path)), { recursive: true });
	}
	hub = await startHub({ content: content.root, cacheDir: cache.dir });
}, 180_000);

afterAll(async () => {
	await hub?.close();
	await content?.cleanup();
	await cache?.cleanup();
});

const record = (value: unknown): Record<string, unknown> => {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(`객체가 아니다: ${JSON.stringify(value)}`);
	return Object.fromEntries(Object.entries(value));
};

const list = (value: unknown): unknown[] => {
	if (!Array.isArray(value)) throw new Error(`목록이 아니다: ${JSON.stringify(value)}`);
	return value;
};

const bootOf = (html: string): unknown => {
	const found = BOOT.exec(html);
	if (found === null) throw new Error(`부트 값이 없다:\n${html}`);
	return JSON.parse(found[1] ?? '');
};

describe('/decks/<id>/present', () => {
	it('/decks/demo/present 가 base 와 ph-boot 를 넣은 플레이어 문서를 낸다', async () => {
		const res = await fetch(`${hub.url}/decks/demo/present`);
		expect(res.status, hub.output()).toBe(200);
		expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
		expect(res.headers.get('cache-control')).toBe('no-store');
		const html = await res.text();

		const base = /<head>\s*<base href="\/g\/([0-9a-f]{16})\/">/.exec(html);
		expect(base, html).not.toBeNull();
		const generation = base?.[1] ?? '';
		// <base> 는 문서가 처음 쓰는 상대 주소보다 앞에 있다. 플레이어의 모듈 스크립트는 세대 폴더 기준 주소다
		expect(html.indexOf('<base ')).toBeLessThan(html.search(/<script type="module"/));
		expect(html.match(/<base /g)).toHaveLength(1);

		const boot = record(bootOf(html));
		expect(boot).toMatchObject({ mode: 'present', generation, deck: { id: 'demo', title: '작은 규칙이 만드는 무늬' } });
		expect(Object.keys(boot).sort()).toEqual(['deck', 'derived', 'generation', 'input', 'mode', 'presenter', 'references', 'requests', 'sceneMetas', 'scenes', 'themes']);
		// 발표 문서는 발표자 보기를 그 덱의 발표자 보기 주소로 연다
		expect(boot.presenter).toBe('/decks/demo/presenter');
		const index: LiveListJson = await (await fetch(hub.url + '/decks.json')).json();
		expect(boot.input).toMatch(/^[0-9a-f]{64}$/);
		expect(boot.input).toBe(index.decks.find((deck) => deck.id === 'demo')?.bake.input);
		// 탭은 덱의 제목을 보인다
		expect(html).toContain('<title>작은 규칙이 만드는 무늬</title>');
		// 예제 매체에는 관계 파일이 없다. 파생본 표는 비어 있고 플레이어는 원본을 쓴다
		expect(boot.derived).toEqual([]);
		const metaIds = list(record(boot.sceneMetas).scenes).map((s) => record(s).id);
		// 세대에는 다른 장면도 있지만 발표 문서에는 이 덱이 쓰는 것만 싣는다
		expect(metaIds).toEqual(['pan-board', 'title', 'two-column']);
		const scenes = record(boot.scenes);
		const themes = record(boot.themes);
		expect(Object.keys(scenes).sort()).toEqual([...metaIds].sort());
		expect(Object.keys(themes)).toContain('default');
		const urls = [
			...Object.values(scenes).flatMap((s) => [record(s).js, ...list(record(s).css)]),
			...Object.values(themes).flatMap((t) => [record(t).css, ...list(record(t).fonts)])
		];
		for (const url of urls) expect(String(url).startsWith(`/g/${generation}/`), String(url)).toBe(true);
		// 부트 값이 가리키는 장면 청크는 그 세대에서 실제로 내준다
		const chunk = await fetch(`${hub.url}${String(record(scenes.title).js)}`);
		expect(chunk.status).toBe(200);
		await chunk.body?.cancel();
	});

	it('덱 글이 스크립트 요소를 깨고 나가지 않는다(</script>, U+2028·2029)', async () => {
		const res = await fetch(`${hub.url}/decks/sneaky/present`);
		expect(res.status, hub.output()).toBe(200);
		const html = await res.text();
		const text = BOOT.exec(html)?.[1] ?? '';
		expect(RAW_DANGER.test(text), text).toBe(false);
		expect(bootOf(html)).toMatchObject({ mode: 'present', deck: { title: SNEAKY_TITLE } });
		// 덱 글이 문서에 스크립트 요소를 만들지 않았다
		expect(html).not.toContain('<script>alert(1)');
		// 탭 제목에도 글자로 들어간다
		expect(html).toContain('<title>&lt;/script&gt;&lt;script&gt;alert(1)&lt;/script&gt;&lt;!--');
	});

	it('id 꼴이 아니거나 없는 덱은 404, 읽지 못한 덱은 오류를 실은 문서', async () => {
		for (const id of ['Not%20An%20Id', 'no-such-deck', '..%2Fdemo']) {
			const res = await fetch(`${hub.url}/decks/${id}/present`);
			expect(res.status, id).toBe(404);
			expect(res.headers.get('content-type'), id).toBe('text/plain; charset=utf-8');
			await res.body?.cancel();
		}

		const res = await fetch(`${hub.url}/decks/broken/present`);
		expect(res.status, hub.output()).toBe(200);
		const html = await res.text();
		expect(html).toMatch(/<head>\s*<base href="\/g\/[0-9a-f]{16}\/">/);
		const boot = record(bootOf(html));
		expect(Object.keys(boot).sort()).toEqual(['errors', 'mode']);
		// 읽지 못한 덱에는 제목이 없어 탭 제목을 바꾸지 않는다
		expect(html).toContain('<title>장면</title>');
		expect(boot).toMatchObject({
			mode: 'present',
			errors: [{ rule: expect.any(String), path: expect.any(String), message: expect.any(String) }]
		});
	});
});

// 덱 카드의 문서(/decks/<id>/card). 발표 주소와 같은 문서를 캡처 모드로 낸다. 갈림도 같다
describe.each(['card', 'capture'])('/decks/<id>/%s', (route) => {
	it('capture 부트 값을 넣은 플레이어 문서를 저장하지 않는 답으로 낸다', async () => {
		const res = await fetch(`${hub.url}/decks/demo/${route}`);
		expect(res.status, hub.output()).toBe(200);
		expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
		expect(res.headers.get('cache-control')).toBe('no-store');
		const html = await res.text();
		const base = /<head>\s*<base href="\/g\/([0-9a-f]{16})\/">/.exec(html);
		expect(base, html).not.toBeNull();
		const boot = record(bootOf(html));
		expect(boot).toMatchObject({ mode: 'capture', generation: base?.[1], deck: { id: 'demo', title: '작은 규칙이 만드는 무늬' } });
		expect(Object.keys(boot).sort()).toEqual(['deck', 'derived', 'generation', 'mode', 'sceneMetas', 'scenes', 'themes']);
		// 캡처 문서는 제목을 바꾸지 않는다
		expect(html).toContain('<title>장면</title>');
	});

	it('id 꼴이 아니거나 없는 덱은 404, 읽지 못한 덱은 오류를 실은 capture 문서', async () => {
		for (const id of ['Not%20An%20Id', 'no-such-deck', '..%2Fdemo']) {
			const res = await fetch(`${hub.url}/decks/${id}/${route}`);
			expect(res.status, id).toBe(404);
			expect(res.headers.get('content-type'), id).toBe('text/plain; charset=utf-8');
			expect(res.headers.get('x-content-type-options'), id).toBe('nosniff');
			await res.body?.cancel();
		}

		const res = await fetch(`${hub.url}/decks/broken/${route}`);
		expect(res.status, hub.output()).toBe(200);
		const boot = record(bootOf(await res.text()));
		expect(Object.keys(boot).sort()).toEqual(['errors', 'mode']);
		expect(boot).toMatchObject({ mode: 'capture', errors: [{ rule: expect.any(String) }] });
	});
});

// 발표자 보기의 문서(/decks/<id>/presenter). 같은 플레이어 문서를 presenter 모드로 낸다. 갈림은 발표 주소와 같다
describe('/decks/<id>/presenter', () => {
	it('/decks/demo/presenter 가 제목·캔버스·노트를 실은 presenter 부트 값과, 덱 제목이 든 탭 제목의 문서를 낸다', async () => {
		const res = await fetch(`${hub.url}/decks/demo/presenter`);
		expect(res.status, hub.output()).toBe(200);
		expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
		expect(res.headers.get('cache-control')).toBe('no-store');
		const html = await res.text();
		expect(html).toMatch(/<head>\s*<base href="\/g\/[0-9a-f]{16}\/">/);
		const boot = record(bootOf(html));
		expect(Object.keys(boot).sort()).toEqual(['canvas', 'frame', 'mode', 'pictures', 'requestPictures', 'screen', 'stops', 'tag', 'title']);
		const audience = await fetch(`${hub.url}/decks/demo/present`);
		expect(audience.status, hub.output()).toBe(200);
		const present = record(bootOf(await audience.text()));
		expect(record(boot.requestPictures)['board-rules']).toMatch(/^[0-9a-f]{64}$/);
		expect(boot.requestPictures).toEqual(record(present.requests).pictures);
		const index: LiveListJson = await (await fetch(hub.url + '/decks.json')).json();
		const demo = index.decks.find((deck) => deck.id === 'demo');
		const input = demo?.bake.input;
		const bytes = await readFile(join(content.root, 'decks/demo/deck.json'));
		const tag = '"' + createHash('sha256').update(bytes).digest('hex') + '"';
		expect(boot.tag).toBe(tag);
		expect(boot.screen).toMatch(/^[0-9a-f]{64}$/);
		const comparison = new URL(String(boot.pictures), hub.url).searchParams.get('comparison');
		expect(demo?.notes).toEqual({ tag, screen: boot.screen, comparison });
		expect(input).toMatch(/^[0-9a-f]{64}$/);
		expect(boot).toMatchObject({ mode: 'presenter', title: '작은 규칙이 만드는 무늬', frame: '/decks/demo/card?input=' + input });
		expect(list(boot.stops).length).toBeGreaterThan(0);
		expect(html).toContain('<title>발표자 보기 · 작은 규칙이 만드는 무늬</title>');
	});

	it('id 꼴이 아니거나 없는 덱은 404, 읽지 못한 덱은 오류를 실은 presenter 문서', async () => {
		for (const id of ['Not%20An%20Id', 'no-such-deck', '..%2Fdemo']) {
			const res = await fetch(`${hub.url}/decks/${id}/presenter`);
			expect(res.status, id).toBe(404);
			await res.body?.cancel();
		}
		const res = await fetch(`${hub.url}/decks/broken/presenter`);
		expect(res.status, hub.output()).toBe(200);
		const boot = record(bootOf(await res.text()));
		expect(Object.keys(boot).sort()).toEqual(['errors', 'mode']);
		expect(boot).toMatchObject({ mode: 'presenter', errors: [{ rule: expect.any(String) }] });
	});
});

it.for(['decks/demo/capture', 'decks/demo/thumbnails/0', 'scenes/title/thumbnail'])('작업 공간이 없거나(404) 감시가 멈추면(503) %s 응답을 저장하지 않는다', { timeout: 120_000 }, async (path, { onTestFinished }) => {
	const repo = await contentRepo();
	onTestFinished(repo.cleanup);
	await repo.addWorktree('first', 'first');
	await repo.addWorktree('second', 'second');
	const barrier = await builderBarrier();
	onTestFinished(barrier.cleanup);
	const server = await startHub({
		content: repo.root,
		nodeArgs: ['--import', fileURLToPath(new URL('../helpers/swap-builder.ts', import.meta.url))],
		env: { HUB_WATCH_LIMIT: '1', PH_TEST_BUILDER: barrier.builderJs }
	});
	onTestFinished(server.close);
	onTestFinished(barrier.open);
	const headersOf = async (path: string) => {
		const response = await fetch(server.url + path, { redirect: 'manual' });
		await response.body?.cancel();
		return [response.status, response.headers.get('cache-control')];
	};
	const absent = await headersOf('/w/absent/' + path);
	// 라이브 빌드가 끝난 뒤 첫 작업 공간의 빌드만 붙잡고, 두 번째 공간을 열어 첫 감시를 밀어낸다.
	expect(await headersOf('/decks/demo/capture')).toEqual([200, 'no-store']);
	await barrier.hold();
	const nextBuild = (await barrier.starts()) + 1;
	const first = headersOf('/w/first/' + path);
	await barrier.started(nextBuild);
	const [redirect] = await headersOf('/w/second');
	expect(redirect, server.output()).toBe(307);
	await barrier.open();
	const second = await headersOf('/w/second/decks/demo/capture');
	expect([absent, await first, second], server.output()).toEqual([
		[404, 'no-store'], [503, 'no-store'], [200, 'no-store']
	]);
});

describe('세대가 없을 때', () => {
	it('첫 빌드가 실패해 세대가 없으면 503 과 빌드 오류를 적은 글이다', async ({ onTestFinished }) => {
		const broken = await copyExampleContent();
		onTestFinished(broken.cleanup);
		const scene = join(broken.root, 'scenes/sample-card/scene.ts');
		await writeFile(scene, (await readFile(scene, 'utf8')) + '\nconst broken: = ;\n');
		const failing = await startHub({ content: broken.root });
		onTestFinished(failing.close);

		const res = await fetch(`${failing.url}/decks/demo/present`);
		expect(res.status, failing.output()).toBe(503);
		expect(res.headers.get('content-type')).toBe('text/plain; charset=utf-8');
		const text = await res.text();
		expect(text).toContain('compile-failed');
		expect(text).toContain('scenes/sample-card/scene.ts');
		expect(text).not.toContain(broken.root);

		// 카드와 캡처의 문서도 같은 갈림이다
		for (const route of ['card', 'capture', 'capture?theme=']) {
			const card = await fetch(`${failing.url}/decks/demo/${route}`);
			expect(card.status, failing.output()).toBe(503);
			expect(card.headers.get('content-type')).toBe('text/plain; charset=utf-8');
			expect(await card.text()).toContain('compile-failed');
		}
	});
});

describe('캡처 테마', () => {
	it('없는 덱은 테마 오류보다 404가 앞서고, 거절된 덱에 유효한 테마를 주면 오류 문서를 낸다', async () => {
		const absent = await fetch(`${hub.url}/decks/no-such-deck/capture?theme=`);
		expect(absent.status).toBe(404);
		await absent.body?.cancel();
		const broken = await fetch(`${hub.url}/decks/broken/capture?theme=plain`);
		expect(broken.status).toBe(200);
		expect(bootOf(await broken.text())).toMatchObject({ mode: 'capture', errors: [{ rule: expect.any(String) }] });
	});

	it.each([
		['no-such-deck', 'theme=plain&theme=default', 404],
		['no-such-deck', 'theme=missing', 404],
		['broken', 'theme=', 400],
		['broken', 'theme=plain&theme=default', 400],
		['broken', 'theme=missing', 400],
		['broken', 'theme=at-import', 400],
		['broken', 'theme=plain', 422],
		['missing-theme', '', 400]
	] as const)('덱 %s의 썸네일에 %s를 주면 응답 코드는 %i이고 저장하지 않는다', async (deck, query, status) => {
		const response = await fetch(`${hub.url}/decks/${deck}/thumbnails/0?${query}`);
		await response.body?.cancel();
		expect(response.status).toBe(status);
		expect(response.headers.get('cache-control')).toBe('no-store');
	});

	it('덱의 테마가 없으면 캡처에서만 거절하고 지정한 테마로 열 수 있다', async () => {
		const url = `${hub.url}/decks/missing-theme`;
		const missing = await fetch(`${url}/capture`);
		expect(missing.status).toBe(400);
		expect(await missing.text()).toContain('이 세대에 테마가 없다: absent');
		for (const [path, theme] of [['present', 'absent'], ['card', 'absent'], ['capture?theme=plain', 'plain']]) {
			const response = await fetch(`${url}/${path}`);
			expect(response.status).toBe(200);
			expect(bootOf(await response.text())).toMatchObject({ deck: { theme } });
		}
	});

	it('그 문서에서만 검사를 통과한 테마를 고른다', async () => {
		const path = join(content.root, 'decks/demo/deck.json');
		const before = await readFile(path, 'utf8');
		const get = async (suffix: string) => bootOf(await (await fetch(`${hub.url}/decks/demo/${suffix}`)).text());
		const card = record(await get('card'));
		expect(await get('capture')).toEqual(card);
		expect(await get('capture?theme=plain')).toEqual({ ...card, deck: { ...record(card.deck), theme: 'plain' } });
		expect(await get('card?theme=plain')).toEqual(card);
		expect(await get('capture')).toEqual(card);
		expect(await readFile(path, 'utf8')).toBe(before);
	});

	it.each([
		['theme=', '하나만'],
		['theme=plain&theme=default', '하나만'],
		['theme=at-import', '테마 at-import'],
		['theme=missing', '테마가 없다'],
		['theme=constructor', '테마가 없다']
	])('검사를 통과한 테마 하나를 가리키지 않는 %s는 거절한다', async (query, why) => {
		for (const deck of ['demo', 'broken']) {
			const res = await fetch(`${hub.url}/decks/${deck}/capture?${query}`);
			expect(res.status, deck).toBe(400);
			expect(res.headers.get('cache-control')).toBe('no-store');
			expect(await res.text()).toContain(why);
		}
	});
});
