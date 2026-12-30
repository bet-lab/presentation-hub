/** 저장 큐 안에서 원본 자료와 발표가 본 그림을 차례로 확인하고 확인 값은 파일에 쓰지 않는다. */
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { requestApi } from '../../src/apps/requests.server.ts';
import { createWriteService, requestPictures, savedPicture } from '../../src/slices/content-landing/index.server.ts';
import { deckReviewApi } from '../../src/slices/deck-editing/index.server.ts';
import { PresenterDeck } from '../../src/slices/presenter-view/boot.model.ts';
import { readPresenterBoot } from '../../src/slices/presenter-view/index.ts';
import { Boot, BootDeck, PresentMode } from '../../src/slices/stage/boot.model.ts';
import { readBoot } from '../../src/slices/stage/boot.wire.ts';
import { requestBody } from '../../src/slices/stage/request-desk.client.ts';
import type { ManifestJson } from '../../src/slices/stage-build/generation.values.ts';
import { scenePathKey } from '../../src/slices/stage-build/scene-source.server.ts';
import { sourceState } from '../../src/slices/stage-build/source-check.server.ts';
import { createGenerationWatch } from '../../src/slices/stage-build/watch.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { HUB } from '../helpers/build.ts';
import { book, fixture, format, path } from './deck-save-fixture.ts';
import { cli, post as hubPost, put } from './theme-fixture.ts';

const origin = 'https://hub.example';
const mark = { n: 1, region: { x: 80, y: 80, w: 240, h: 200 } };
const input = { deck: 'book', text: '① 둘레를 비워 주세요.', target: { segment: 'a', marks: [mark] } };
/** 같은 코드로 그린 구간을 다른 장면이나 테마로 바꿔 쓰지 않는다. */
const drawing = { of: (scene: string, theme: string) => scene + '/' + theme, beatDur: () => 600 };

it('파일 편집 실험의 두 창은 화면 서명을 함께 쓰고, 표시한 번호와 원본도 같은 구간 그림으로 확인한다', async () => {
	const repo = await fixture();
	const hub = await repo.start();
	const trial = await hubPost(hub, 'experiment', { action: 'try', name: 'paper' });
	expect(await trial.json(), hub.output()).toMatchObject({ owner: 'files' });
	const base = hub.url + '/w/paper/decks/book';
	/** 두 문서에 서버가 실제로 실은 값만 각 창의 판독기에 넘긴다. */
	const boot = async (address: string) => {
		const response = await fetch(address);
		expect(response.status, hub.output()).toBe(200);
		return /id="ph-boot">([\s\S]*?)<\/script>/.exec(await response.text())?.[1] ?? '';
	};
	const stage = readBoot(await boot(base + '/present'), base + '/present');
	if (!(stage instanceof Boot && stage.mode instanceof PresentMode && stage.mode.deck instanceof BootDeck)) {
		throw new Error('청중 화면의 덱을 열지 못했다.');
	}
	const view = readPresenterBoot(await boot(base + '/presenter'), base + '/presenter');
	if (!(view instanceof PresenterDeck)) throw new Error('발표자 보기의 덱을 열지 못했다.');
	const { screen, requests } = stage.mode.deck;
	expect(screen?.text).toMatch(/^[a-f0-9]{64}$/);
	expect(view.source?.screen).toBe(screen?.text);
	expect(view.stops[0].anchor).toMatchObject({ id: 'a', progress: 0 });
	const picture = view.requestPictures?.get('a');
	expect(picture).toMatch(/^[a-f0-9]{64}$/);
	expect(picture).toBe(requests?.pictures?.get('a'));
	if (!requests || !picture) throw new Error('발표 문서에 요청할 그림이 없다.');
	expect(requests.url.path).toBe('/api/w/paper/requests');
	const endpoint = hub.url + requests.url.path;
	expect(await (await fetch(endpoint + '?access=1')).json()).toEqual({ writable: false, held: false, canCreate: true });
	const object = { name: '제목', from: '/title', data: { text: '처음' } };
	const marks = [{ n: 2, region: mark.region, object }];
	const body = requestBody(requests.deck.text, {
		spot: { slide: 1, segment: 'a' }, text: '②를 키워 주세요.', marks, pictures: { 2: picture }
	});
	/** 처음 본 번호와 그림을 그대로 보낸다. */
	const send = (from = hub.url) => fetch(endpoint, {
		method: 'POST', headers: { origin: from, 'content-type': 'application/json' }, body
	});
	expect((await send(origin)).status).toBe(403);
	const work = repo.root + '.workspaces/paper';
	const first = book.segments[0];
	await writeFile(join(work, path), format({ ...book, segments: [{ ...first, notes: '발표자 노트' }] }));
	const saved = await send();
	expect(saved.status, hub.output()).toBe(201);
	const { id } = await saved.json();
	const file = 'decks/book/requests/' + id + '.json';
	expect(JSON.parse(await readFile(join(work, file), 'utf8'))).toEqual({
		id, at: expect.any(String), status: 'open', text: '②를 키워 주세요.', target: { segment: 'a', marks }
	});
	const audience = await (await fetch(endpoint)).json();
	expect(audience.requests).toMatchObject([{ file, place: { samePicture: true } }]);
	expect(audience.requests[0]).not.toHaveProperty('requester');
	const inbox = await (await fetch(endpoint + '?inbox=1')).json();
	expect(inbox.requests).toMatchObject([{ file, requester: { id: 'local' }, place: { samePicture: true } }]);
	expect(await repo.head()).toBe(repo.initial);
	await writeFile(join(work, path), format({ ...book, segments: [{ ...first, seed: first.seed + 1 }] }));
	const stale = await send();
	expect(stale.status).toBe(409);
	expect(await stale.json()).toMatchObject({ issues: [{ rule: 'request-picture' }] });
	expect((await (await fetch(endpoint)).json()).requests).toMatchObject([{ file, place: { samePicture: false } }]);
}, 150_000);

it('빌드 실패 중 새 장면이나 기존 장면에 파일을 더하면 뿌리와 그 위의 glob, 같은 이름만 보류한다', { timeout: 120_000 }, async () => {
	const repo = await fixture();
	const card = join(HUB, 'examples/content/scenes/sample-card');
	await cp(card, join(repo.root, 'scenes/sample-card'), { recursive: true });
	const declaration = await readFile(join(card, 'scene.ts'), 'utf8');
	const define = (id: string) => declaration.replace('sample-card', id);
	await put(repo.root, 'scenes/list/scene.ts', define('list'));
	await put(repo.root, 'scenes/list/Scene.svelte',
		`<script>const items = import.meta.glob('../*/item.txt', { eager: true, query: '?raw' });</script><p>{Object.keys(items).length}</p>`);
	await put(repo.root, 'scenes/above/scene.ts', define('above'));
	await put(repo.root, 'scenes/above/Scene.svelte',
		`<script>const items = import.meta.glob('./**/item.txt', { base: '../..', eager: true, query: '?raw' });</script><p>{Object.keys(items).length}</p>`);
	await put(repo.root, path, {
		...book, segments: ['sample-card', 'list', 'above', 'title'].map((scene) => ({ ...book.segments[0], id: scene, scene }))
	});
	await repo.git('add', '-A');
	await repo.git('commit', '-qm', '내용 장면 셋과 기본 장면');
	const hub = await repo.start();
	await cli(hub, repo.dir, 0, 'try', 'paper');
	const work = repo.root + '.workspaces/paper';
	const present = async () => {
		const response = await fetch(hub.url + '/w/paper/decks/book/present');
		const html = await response.text();
		expect(response.status, html.slice(0, 300) + hub.output()).toBe(200);
		const boot = JSON.parse(/id="ph-boot">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '{}');
		return boot.requests as { url: string; pictures: Record<string, string> };
	};
	const { url, pictures } = await present();
	const post = async (segment: string) => {
		const picture = pictures[segment];
		expect(picture).toMatch(/^[0-9a-f]{64}$/);
		const response = await fetch(hub.url + url, {
			method: 'POST', headers: { origin: hub.url, 'content-type': 'application/json' },
			body: JSON.stringify({ ...input, target: { segment, marks: [mark] }, picture })
		});
		return { status: response.status, body: await response.json() };
	};
	const refused = { status: 409, body: { issues: [{ rule: 'request-picture' }] } };
	// 처음에는 일치하는 파일이 없는 glob이다. 실제 빌드가 실패하고 다시 연 발표도 앞 세대를 쓴다.
	await put(work, 'scenes/draft/scene.ts', define('draft'));
	await put(work, 'scenes/draft/item.txt', '새 항목');
	await put(work, 'scenes/draft/Scene.svelte', '<script>const broken = ;</script>');
	const events = await fetch(hub.url + '/w/paper/events', { signal: AbortSignal.timeout(45_000) });
	const reader = events.body?.pipeThrough(new TextDecoderStream()).getReader();
	if (!reader) throw new Error('실험의 빌드 알림을 열지 못했다.');
	repo.close.push(() => reader.cancel());
	let received = '';
	while (!received.includes('compile-failed')) {
		const { done, value } = await reader.read();
		if (done) throw new Error(received);
		received += value;
	}
	expect((await present()).pictures).toEqual(pictures);
	expect(await post('list')).toMatchObject(refused);
	expect.soft(await post('above')).toMatchObject(refused);
	const saved = await post('sample-card');
	expect(saved).toMatchObject({ status: 201, body: { target: { segment: 'sample-card', marks: [mark] } } });
	expect(JSON.parse(await readFile(join(work, 'decks/book/requests', saved.body.id + '.json'), 'utf8'))).toEqual(saved.body);
	expect((await post('title')).status).toBe(201);
	// 새 장면을 걷은 뒤에도 빌드는 계속 실패한다. 기존 파일의 수정과 하위 폴더에 새로 생긴 파일을 구별한다.
	await put(work, 'scenes/sample-card/Scene.svelte', '<script>const broken = ;</script>');
	await rm(join(work, 'scenes/draft'), { recursive: true });
	expect(await post('sample-card')).toMatchObject(refused);
	expect((await post('above')).status).toBe(201);
	await put(work, 'scenes/sample-card/parts/item.txt', '하위 항목');
	expect(await post('above')).toMatchObject(refused);
	expect((await post('title')).status).toBe(201);
	await put(work, 'scenes/title/scene.ts', define('title'));
	await put(work, 'scenes/title/Scene.svelte', '<p>같은 이름</p>');
	expect(await post('title')).toMatchObject(refused);
});

it('새 장면 파일은 그림 확인에서만 좁혀 본다. 옛 세대, 기존 파일 삭제, 미리 기록한 경로는 보류한다', async () => {
	const repo = await fixture();
	const settings = { hubRoot: repo.dir, contentRoot: repo.root, cacheDir: join(repo.dir, 'cache') };
	const watch = createGenerationWatch({ settings, builderJs: '', onBuild() {} }, true);
	const { generations } = watch;
	repo.close.push(generations.close);
	await generations.idle();
	const card = { scenes: ['card'], theme: 'default' };
	const manifest: ManifestJson = {
		id: 'a'.repeat(16), player: { html: '', js: '', css: [] }, themes: {}, scenes: {},
		// waiting에는 아직 일치하는 파일이 없다. partial은 선언만 있어 장면 목록에 없다.
		sceneInputs: ['scenes', 'scenes/card', 'scenes/waiting'].map((path) => [scenePathKey('content', path), ['card']])
	};
	await put(repo.root, 'scenes/card/scene.ts', '카드');
	await put(repo.root, 'scenes/partial/scene.ts', '선언');
	const live = sourceState(settings);
	const adopt = (manifest: ManifestJson) => watch.adopt({ dir: repo.dir, themeErrors: [], manifest }, { live, folders: [] });
	const current = { ...manifest, sceneRootGlobs: { content: [], 'hub-src': [] } };
	for (const incomplete of [manifest, { ...current, sceneInputs: [] }]) {
		adopt(incomplete);
		await put(repo.root, 'scenes/draft/scene.ts', '새 파일');
		expect(generations.settled(card)).toBe(false);
		await rm(join(repo.root, 'scenes/draft'), { recursive: true });
	}
	adopt(current);
	await put(repo.root, 'scenes/draft/scene.ts', '새 파일');
	expect(generations.settled(card)).toBe(true);
	expect(generations.confirmSources(card)).toBe(false);
	await rm(join(repo.root, 'scenes/draft'), { recursive: true });
	expect(generations.confirmSources(card)).toBe(true);
	await put(repo.root, 'scenes/waiting/new.ts', '새로 일치하는 파일');
	expect(generations.settled(card)).toBe(false);
	await rm(join(repo.root, 'scenes/waiting'), { recursive: true });
	expect(generations.settled(card)).toBe(true);
	await put(repo.root, 'scenes/partial/Scene.svelte', '뒤늦게 쓴 본문');
	expect(generations.settled(card)).toBe(true);
	await rm(join(repo.root, 'scenes/partial'), { recursive: true });
	expect(generations.settled(card)).toBe(false);
});

it('다른 장면을 고치는 중에는 이전 세대를 쓰고 같은 장면이나 테마의 파일이 달라졌을 때만 보류한다', async () => {
	const repo = await fixture();
	const settings = { hubRoot: repo.dir, contentRoot: repo.root, cacheDir: join(repo.dir, 'cache') };
	const paths = ['scenes/other/Scene.svelte', 'scenes/title/Scene.svelte', 'themes/ink/theme.css'];
	for (const path of paths) {
		await mkdir(join(repo.root, path, '..'), { recursive: true });
		await writeFile(join(repo.root, path), '처음');
	}
	// 빌더와 알림을 멈춰 둔다. 발표를 그린 직후 원본만 바뀐 상황이다.
	const watch = createGenerationWatch({ settings, builderJs: '', onBuild() {} }, true);
	const { generations } = watch;
	repo.close.push(generations.close);
	await generations.idle();
	const title = { scenes: ['title'], theme: 'default' };
	expect(generations.settled(title)).toBe(false);
	watch.adopt({
		dir: repo.dir, themeErrors: [],
		manifest: {
			id: 'a'.repeat(16), player: { html: '', js: '', css: [] }, themes: {}, scenes: {},
			sceneInputs: paths.slice(0, 2).map((path) => [scenePathKey('content', path), [path.split('/')[1]]])
		}
	}, { live: sourceState(settings), folders: [] });
	expect(generations.settled(title)).toBe(true);
	await writeFile(join(repo.root, paths[0]), '다른 장면을 바꿨다');
	await writeFile(join(repo.root, paths[2]), '다른 테마를 바꿨다');
	expect(generations.settled(title)).toBe(true);
	expect(generations.settled({ ...title, theme: 'ink' })).toBe(false);
	expect(generations.settled({ ...title, scenes: ['title', 'other'] })).toBe(false);
	await writeFile(join(repo.root, paths[1]), '제목을 바꿨다');
	expect(generations.settled(title)).toBe(false);
});

it('새 요청·노트·뒤쪽 장만 바뀌면 받고, 표시한 그림이나 코드가 달라지면 커밋하지 않는다', async () => {
	const repo = await fixture();
	const shown = { ...book, pageFrame: true };
	const first = shown.segments[0];
	const saved = { ...shown, segments: [{ ...first, notes: '발표자만 보는 글' }, { ...first, id: 'b' }] };
	await writeFile(join(repo.root, path), format(saved));
	await repo.git('commit', '-qam', '노트와 뒤쪽 장을 더했다');
	const review = deckReviewApi(async () => ({ scenes: [] }));
	const service = createWriteService({ hubRoot: HUB, contentRoot: repo.root }, {
		readCheckout, validate: async () => true,
		requests: {
			...requestApi(HUB), changed() {}, workspaceChanged() {}, workspaceListChanged() {},
			picture: savedPicture({ deck: review.deck, live: async () => drawing, workspace: async () => null })
		}
	}, { testResources: false });
	repo.close.push(service.close);
	await service.ready;
	/** 실제 새 요청 주소로 받은 본문을 읽어 임시 Git에 저장한다. */
	const post = (body: object) => service.requests(new Request(origin + '/api/requests', {
		method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body)
	}), {});
	const picture = requestPictures({ ok: true, deck: shown }, drawing)?.a;
	expect(picture).toMatch(/^[0-9a-f]{64}$/);
	for (const body of [input, { ...input, picture }, { ...input, picture }]) {
		const response = await post(body);
		expect(response.status).toBe(201);
		const result = await response.json();
		const file = JSON.parse(await readFile(join(repo.root, 'decks/book/requests', result.id + '.json'), 'utf8'));
		expect(file).toEqual(result);
		expect(file).not.toHaveProperty('picture');
		expect(file.target).toEqual(input.target);
	}
	const head = await repo.head();
	const moved = { ...shown, segments: [{ ...first, props: { title: '다른 글' } }] };
	const old = requestPictures({ ok: true, deck: moved }, drawing)?.a;
	const previous = requestPictures({ ok: true, deck: shown }, { ...drawing, of: () => '이전 코드' });
	for (const picture of [old, previous?.a, requestPictures({ ok: true, deck: saved }, drawing)?.b]) {
		const stale = await post({ ...input, picture });
		expect(stale.status).toBe(409);
		expect(await stale.json()).toMatchObject({
			message: '발표를 연 뒤 그림이 바뀌었습니다. 발표를 다시 열고 대상을 다시 가리켜 주세요.',
			issues: [{ path: '/picture', rule: 'request-picture', message: '발표를 연 뒤 그림이 바뀌었습니다.' }]
		});
	}
	const object = { name: '글', from: '/title', data: { text: '다른 글' } };
	const changed = await post({ ...input, picture: old, target: { segment: 'a', marks: [{ ...mark, object }] } });
	expect(changed.status).toBe(422);
	expect((await changed.json()).issues[0].path).toBe('/target/marks/0/object/from');
	expect(await repo.head()).toBe(head);
});
