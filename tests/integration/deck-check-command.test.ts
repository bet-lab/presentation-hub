// 덱 검사 명령(hub deck check)의 본체. 실제 빌더로 예제 내용의 복사본을 빌드하고 덱은 배선이 쓰는 함수로 연다. 그려 보는 일은 가짜에
// 맡긴다(브라우저가 필요 없다). 실제 화면에서 넘친 글과 걸지 못한 값은 e2e(tests/e2e/deck-check.spec.ts)가 본다.
import { cp, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { checkMedia } from '../../src/apps/cli/check-media.ts';
import { checkedThemeWarning, openCheckedDeck } from '../../src/apps/cli/print-deck.ts';
import { segmentTitle } from '../../src/slices/deck-editing/index.server.ts';
import { scanScenes } from '../../src/slices/scene-catalog/index.server.ts';
import { deckCheckMain, type DrawDeckStops } from '../../src/slices/stage-build/index.server.ts';
import { expandDeck } from '../../src/slices/timeline/index.ts';
import { HUB, copyExampleContent, tempDir } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { HUB_THEME_CONTRACT } from '../helpers/theme.ts';

const MODULE = pathToFileURL(join(HUB, 'package.json')).href;
const MISSING = `media:${'0'.repeat(64)}`;

type Request = Parameters<DrawDeckStops>[0];
const noDraw: DrawDeckStops = async () => { throw new Error('그리지 않는다'); };
const clean: DrawDeckStops = async ({ documents }) =>
	documents.flatMap(({ indices }) => indices.map((at) => ({ at, ok: true, clearance: { reason: 'no-subtitle' }, findings: [], missing: [] })));

let root = '';
let cleanup = async (): Promise<void> => {};
beforeAll(async () => {
	({ root, cleanup } = await copyExampleContent());
});
afterAll(() => cleanup());
afterEach(() => {
	vi.restoreAllMocks();
});

async function run(args: string[], draw: DrawDeckStops = noDraw): Promise<{ code: number; out: string; err: string }> {
	const seen = { out: '', err: '' };
	vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => { seen.out += String(chunk); return true; });
	vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => { seen.err += String(chunk); return true; });
	const code = await deckCheckMain([...args, '--content', root], {}, HUB, MODULE, {
		listScenes: scanScenes, themeContract: HUB_THEME_CONTRACT, openDeck: openCheckedDeck, checkMedia, expandDeck, segmentTitle, drawStops: draw,
		themeWarning: checkedThemeWarning
	});
	return { code, ...seen };
}

const title = (id: string, over: object = {}) =>
	({ id, scene: 'title', sceneVersion: 1, seed: 1, props: { title: `제목 ${id}` }, beats: [], ...over });
const put = (id: string, segments: unknown[], over: object = {}) =>
	putDeck(root, id, JSON.stringify({ ...JSON.parse(deckJson({ id, title: id, segments })), ...over }));
/** 문서의 부트 값(#ph-boot)에 실은 덱의 구간 */
const segmentsIn = (html: string): { scene: string; beats: unknown[]; part?: string }[] =>
	JSON.parse(/<script type="application\/json" id="ph-boot">(.*?)<\/script>/s.exec(html)?.[1] ?? '{}').deck.segments;

describe('덱 검사 명령의 본체', { timeout: 120_000 }, () => {
	it('문제가 없는 덱은 0으로 끝나고 내용 폴더에 아무것도 남기지 않는다', async () => {
		const git = gitIn(root);
		await git('init', '--quiet', '-b', 'main');
		await git('add', '--all');
		const files = async () => [
			await git('status', '--porcelain'),
			...(await readdir(root, { recursive: true })).filter((path) => !path.startsWith('.git')).toSorted()
		];
		const before = await files();
		const temp = await tempDir('deck-check-test-');
		vi.stubEnv('TMPDIR', temp.dir);
		const ran = await run(['demo', '--no-draw']);
		vi.unstubAllEnvs();
		expect(ran).toEqual({ code: 0, out: '덱 demo · 구간 4개 · 정지 자리 9개 · 그려 본 정지 자리 0개\n오류 0개 · 경고 0개\n', err: '' });
		expect(await files()).toEqual(before);
		// Linux에서는 패키지 관리자를 부른 Node가 제 컴파일 캐시를 여기에 둔다. 명령이 만든 것이 아니다
		expect((await readdir(temp.dir)).filter((name) => name !== 'node-compile-cache')).toEqual([]);
		await temp.cleanup();
	});

	it('틀린 칸과 없는 장면은 구간 번호와 칸을 적고 1로 끝난다', async () => {
		await put('wrong', [title('one'), title('two', { props: { title: 3 } })]);
		const wrong = await run(['wrong', '--no-draw']);
		expect(wrong.code).toBe(1);
		expect(wrong.out.split('\n').slice(0, 3)).toEqual([
			'덱 wrong · 구간 2개 · 정지 자리 2개 · 그려 본 정지 자리 0개',
			'오류 · 2번 「제목」 · /props/title · 이 칸의 값은 글(문자열)이어야 한다',
			'오류 1개 · 경고 0개'
		]);
		await put('scene', [title('one'), title('two', { scene: 'absent' })]);
		const scene = await run(['scene', '--no-draw', '--json']);
		expect(scene.code).toBe(1);
		expect(JSON.parse(scene.out)).toMatchObject({
			deck: 'scene', segments: 2, stops: 2, drawn: 0, clearance: [],
			issues: [{
				level: 'error', rule: 'unknown-scene', path: '/scene', stop: null,
				segment: { number: 2, id: 'two', title: '제목 two', scene: 'absent' }
			}]
		});
	});

	it('덱의 언어를 테마가 다 지원하지 않으면 경고만 적고 0으로 끝난다', async () => {
		const file = join(root, 'themes/night-field/theme.json');
		const text = await readFile(file, 'utf8');
		await writeFile(file, JSON.stringify({ ...JSON.parse(text), languages: ['ko'] }));
		try {
			await put('english', [title('one')], { theme: 'night-field', language: 'en' });
			const ran = await run(['english', '--no-draw', '--json']);
			expect(ran.code).toBe(0);
			expect(JSON.parse(ran.out).issues).toMatchObject([{ level: 'warning', rule: 'theme-language', path: '/theme', segment: null }]);
			await put('unset', [title('one')], { theme: 'night-field' });
			expect(JSON.parse((await run(['unset', '--no-draw', '--json'])).out).issues).toEqual([]);
		} finally {
			await writeFile(file, text);
		}
	});

	it('구간이 없는 덱은 발표할 수 없으니 오류로 적고 1로 끝난다', async () => {
		await put('empty', []);
		expect(await run(['empty'])).toEqual({
			code: 1, err: '',
			out: '덱 empty · 구간 0개 · 정지 자리 0개\n오류 · 덱 전체 · /segments · 구간이 하나도 없어 발표할 수 없습니다. 구간을 넣으세요.\n오류 1개 · 경고 0개\n'
		});
		expect(JSON.parse((await run(['empty', '--no-draw', '--json'])).out).issues).toMatchObject([{ rule: 'no-segments', path: '/segments' }]);
	});

	it('없는 덱과 읽을 수 없는 덱은 1로 끝난다', async () => {
		expect(await run(['nope'])).toMatchObject({ code: 1, out: expect.stringMatching(/^오류 · 덱 전체 · 덱 파일이 없다/m) });
		await putDeck(root, 'broken', '{');
		expect(await run(['broken'])).toMatchObject({ code: 1, out: expect.stringMatching(/^오류 · 덱 전체 · JSON 으로 읽을 수 없다/m) });
	});

	it('쓰는 법이 틀렸거나 빌드하지 못하면 표준 오류에 적고 2로 끝난다', async () => {
		for (const args of [[], ['demo', 'pages'], ['demo', '--draw']]) {
			expect(await run(args)).toMatchObject({ code: 2, out: '', err: expect.stringContaining('사용법: hub deck check') });
		}
		const file = join(root, 'scenes/sample-card/Scene.svelte');
		const source = await readFile(file, 'utf8');
		await writeFile(file, `${source}\n{#if}`);
		try {
			expect(await run(['demo'])).toMatchObject({ code: 2, out: '', err: expect.stringContaining('sample-card') });
		} finally {
			await writeFile(file, source);
		}
	});

	it('검사하는 동안 덱이 바뀌면 결과를 내지 않고 2로 끝난다', async () => {
		await put('moving', [title('one')]);
		const ran = await run(['moving'], async (o) => {
			await put('moving', [title('one'), title('two')]);
			return clean(o);
		});
		expect(ran).toEqual({ code: 2, out: '', err: '검사하는 동안 덱이 바뀌었습니다. 다시 돌리세요.\n' });
	});

	it('구간마다 그 구간만 그리는 문서를 짓되 멈춤점의 자리와 앞 구간의 시간은 그대로 둔다', async () => {
		const part = { part: 'p', beats: [{ at: 1 }] };
		await put('parts', [title('one', part), title('two', { ...part, enter: { kind: 'push' } }), title('three')]);
		const asked: Request[] = [];
		const ran = await run(['parts'], async (o) => { asked.push(o); return clean(o); });
		expect(ran.code, ran.out + ran.err).toBe(0);
		expect(asked[0]).toMatchObject({
			stops: 5, canvas: { w: 1280, h: 720 }, documents: [{ indices: [0, 1] }, { indices: [2, 3] }, { indices: [4] }]
		});
		const second = segmentsIn(asked[0]?.documents[1]?.document ?? '');
		expect(second.map(({ scene }) => scene === 'title')).toEqual([false, true, false]);
		expect(second[0]).toMatchObject({ part: 'p', beats: [{ at: 1, dur: expect.any(Number) }] });
		expect(await stat(asked[0]?.generationDir ?? '').catch(() => null)).toBeNull();
	});

	it('본문의 균형과 글자 크기는 내용 폴더의 장면만 재게 하고, 찾은 것은 경고로 적고 0으로 끝난다', async () => {
		// 이어 그릴 수 있는 장면은 예제에 없어 카드 장면을 고쳐 하나 둔다
		const source = join(root, 'scenes/sample-card');
		await cp(source, join(root, 'scenes/long-card'), { recursive: true });
		const meta = await readFile(join(source, 'scene.ts'), 'utf8');
		await writeFile(join(root, 'scenes/long-card/scene.ts'), meta.replace("id: 'sample-card',", "id: 'long-card', continuable: true,"));
		const card = (id: string, over: object = {}) => title(id, { scene: 'long-card', ...over });
		await put('balance', [
			card('one', { beats: [{ at: 0.5 }, { at: 1 }] }),
			title('two'),
			card('three', { part: 'p', range: [0, 0.5], beats: [{ at: 0.5 }] }),
			card('four', { part: 'p', range: [0.5, 1], beats: [{ at: 1 }], enter: { kind: 'continue' } })
		]);
		const asked: Request[] = [];
		const ran = await run(['balance'], async (o) => {
			asked.push(o);
			const type = {
				steps: [{ name: '--font-size-xs', px: 16 }], texts: [{ text: '작은 글', px: 9, plot: false }], heavy: 600,
				plot: [{ role: 'legend', text: '굵은 범례', px: 18, weight: 700, contrast: null }]
			};
			return (await clean(o)).map((stop) => {
				if (!stop.ok || (stop.at !== 2 && stop.at !== 3)) return stop;
				return stop.at === 2 ? { ...stop, body: { above: 40, below: 120 }, type } : { ...stop, type };
			});
		});
		// 허브의 장면(title)과 뒤 구간이 이어 그리는 구간은 균형을 재지 않는다
		expect(asked[0]?.documents.map(({ indices, settled }) => [indices, settled])).toEqual([
			[[0, 1, 2], 2], [[3], null], [[4, 5], null], [[6, 7], 7]
		]);
		expect(ran.out).toMatch(/^경고 · 1번 .* · 멈춤점 2 · 본문 위 40px, 아래 120px로 위로 40px 쏠렸습니다\./m);
		expect(ran.out).toMatch(/^경고 · 1번 .* · 멈춤점 2 · 글자가 작아 뒷자리에서 읽기 어렵습니다: 9px 「작은 글」\./m);
		// 허브의 장면은 글자 크기를 알리지 않고 그래프 글자의 강약만 알린다
		expect(ran.out.split('\n').filter((line) => line.includes('· 2번 '))).toEqual([
			expect.stringMatching(/· 도착 · 그래프에서 거드는 글이 굵습니다: 범례 「굵은 범례」\./)
		]);
		expect(ran.out).toMatch(/오류 0개 · 경고 4개\n$/);
		expect(ran.code, ran.out + ran.err).toBe(0);
	});

	it('준비하지 못한 멈춤점과 그 때문에 그리지 못한 멈춤점을 저마다 오류로 적는다', async () => {
		await put('stuck', [title('one'), title('two', { beats: [{ at: 0.5 }, { at: 1 }] }), title('three'), title('four')]);
		const ran = await run(['stuck'], async () => [
			{ at: 0, ok: true, clearance: { reason: 'no-subtitle' }, findings: [], missing: [] },
			{ at: 1, ok: false, message: 'ready-timeout 1' }
		]);
		expect(ran.code).toBe(1);
		expect(ran.out.split('\n')).toEqual([
			'덱 stuck · 구간 4개 · 정지 자리 6개 · 그려 본 정지 자리 1개',
			expect.stringMatching(/^오류 · 덱 전체 · 정지 자리 2개를 그려 보지 못했습니다\. 잇달아 실패한 구간을/),
			'오류 · 2번 「제목 two」 · 도착 · 이 화면을 준비하지 못했습니다. ready-timeout 1',
			expect.stringMatching(/^오류 · 2번 「제목 two」 · 이 구간의 정지 자리 2개를 그려 보지 못했습니다\./),
			'오류 3개 · 경고 0개', ''
		]);
	});

	it('이 기기에 없는 매체와 없는 테마는 칸과 함께 오류로 적고, 그릴 수 없는 구간을 그리지 않는다', async () => {
		await put('media', [title('one'), { ...title('two'), scene: 'full-image', sceneVersion: 3, props: { image: MISSING, caption: '그림', fit: 'fill', zoom: 1, centerX: 0.5, centerY: 0.5 } }]);
		const asked: Request[] = [];
		const media = await run(['media'], async (o) => { asked.push(o); return clean(o); });
		expect(media.code).toBe(1);
		expect(media.out).toContain('덱 media · 구간 2개 · 정지 자리 2개 · 그려 본 정지 자리 1개\n오류 · 2번 「그림」 · /props/image · 이 기기에 매체 파일이 없고');
		expect(asked[0]?.documents.map(({ indices }) => indices)).toEqual([[0]]);
		await put('theme', [title('one')], { theme: 'absent' });
		expect(await run(['theme'])).toMatchObject({ code: 1, out: expect.stringContaining('오류 · 덱 전체 · /theme · 테마 absent를 찾지 못했습니다') });
	});

	it('쓰지 않는 버전은 그리지 않되, 그 버전에서 찾은 것은 버전의 자리와 함께 알린다', async () => {
		const other = (id: string, over: object = {}) => ({ ...title(id), name: `버전 ${id}`, ...over });
		const takes = (...rest: object[]) => ({ takes: [{ id: 'now', name: '지금', use: true }, ...rest] });
		// 그 커밋의 장면은 지금 세대에 없다. 발표에는 나가지 않으므로 경고다
		await put('kept', [title('one', takes(other('gone', { scene: 'absent', at: 'c'.repeat(40) }))), title('two')]);
		const asked: Request[] = [];
		const kept = await run(['kept'], async (o) => { asked.push(o); return clean(o); });
		expect(kept.code, kept.out + kept.err).toBe(0);
		expect(kept.out).toMatch(/^덱 kept · 구간 2개 · 정지 자리 2개\n경고 · 1번 「제목 one」 · \/takes\/1/);
		expect(kept.out).toMatch(/오류 0개 · 경고 1개\n$/);
		expect(asked[0]?.documents.map(({ indices }) => indices)).toEqual([[0], [1]]);
		expect(asked[0]?.documents.map(({ document }) => document).join('')).not.toMatch(/버전 gone|absent/);

		await put('kept-wrong', [title('one', takes(other('wrong', { props: { title: 3 } })))]);
		expect(await run(['kept-wrong', '--no-draw'])).toMatchObject({
			code: 1, out: expect.stringMatching(/^오류 · 1번 「제목 one」 · \/takes\/1\/props\/title · 이 칸의 값은 글\(문자열\)이어야 한다$/m)
		});

		await put('kept-media', [title('one', takes(other('picture', { scene: 'full-image', props: { image: MISSING, caption: '그림' } })))]);
		const media = await run(['kept-media'], clean);
		expect(media).toMatchObject({
			code: 1, out: expect.stringMatching(/^오류 · 1번 「제목 one」 · \/takes · 쓰지 않는 버전이 가리킵니다\. 이 기기에 매체 파일이 없고/m)
		});
		expect(media.out).toMatch(/^덱 kept-media · 구간 1개 · 정지 자리 1개\n/);
		expect(media.out).not.toContain('그려 보지 않았습니다');
	});

	it('짝을 잃은 전환과 넘친 글, 모든 멈춤점에서 걸지 못한 값은 경고로 적고 0으로 끝난다', async () => {
		await put('warned', [
			title('one'),
			title('two', { enter: { kind: 'continue' }, beats: [{ at: 1 }], adjust: [{ at: '/title', size: 60 }, { at: '3', tag: 'p', size: 40 }] })
		], { type: { title: { font: 'gothic' } } });
		const deckFont = { segment: null, item: null, font: 'gothic' };
		const lost = (item: number) => ({ segment: 1, item, font: null });
		const ran = await run(['warned'], async () => [
			{ at: 0, ok: true, clearance: { reason: 'no-subtitle' }, findings: [], missing: [deckFont] },
			{ at: 1, ok: true, clearance: { reason: 'no-subtitle' }, findings: ['h1 「제목 two」 가 캔버스(1280×720) 밖으로 나간다(왼쪽 1)'], missing: [deckFont, lost(0), lost(1)] },
			{ at: 2, ok: true, clearance: { reason: 'no-subtitle' }, findings: ['h1 「제목 two」 가 캔버스(1280×720) 밖으로 나간다(왼쪽 2)'], missing: [deckFont, lost(1)] }
		]);
		expect(ran.code, ran.out + ran.err).toBe(0);
		expect(ran.out.split('\n')).toEqual([
			'덱 warned · 구간 2개 · 정지 자리 3개',
			expect.stringMatching(/^경고 · 덱 전체 · \/type\/title\/font · 테마에 없는 글꼴 이름이라 .*gothic/),
			expect.stringMatching(/^경고 · 2번 「제목 two」 · \/enter · 컴포넌트 "title" 는 이어 가기/),
			expect.stringMatching(/^경고 · 2번 「제목 two」 · \/adjust\/1 · 덧씌운 값을 걸 요소를/),
			'경고 · 2번 「제목 two」 · 도착 · /props/title · h1 「제목 two」 가 캔버스(1280×720) 밖으로 나간다(왼쪽 1) · 외 1곳',
			'오류 0개 · 경고 4개', ''
		]);
	});
});

it('제외 뒤의 진단은 파일 번호를 쓰고 제외한 장수를 적는다', { timeout: 120_000 }, async () => {
	await put('numbered', [title('first', { skip: true }), title('middle'), title('last', { scene: 'missing' })]);
	const ran = await run(['numbered', '--no-draw']);
	expect(ran.out).toMatch(/구간 3개 · 제외 1개 · 정지 자리 2개.*\n오류 · 3번 「제목 last」/);
	await put('none', [title('first', { skip: true })]);
	const none = await run(['none', '--no-draw']);
	expect(none.code).toBe(1);
	expect(none.out).toContain('모든 슬라이드가 제외');
});
