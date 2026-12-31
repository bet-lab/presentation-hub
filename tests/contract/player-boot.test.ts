// 플레이어 문서의 부트 값 계약. 쓰는 쪽(stage-build 의 playerDocument 가 세대의 player.html 에 넣는 #ph-boot)과 읽는 쪽
// (stage 의 readBoot)이 꼴을 따로 적는다. 여기서 둘이 같은지 본다: 타입이 대입되고, 실제로 빌드한 세대와 예제 덱으로 쓴 문서의
// 부트 값을 플레이어가 받으며(덱을 연 경우와 열지 못한 경우), 읽은 값이 쓴 세대·장면·테마와 같다.
// 발표자 보기 문서(stage-build 의 presenterDocument)의 부트 값은 presenter-view 의 readPresenterBoot 가 읽는다. 노트는 deck-catalog 의
// presenterDeck 이 연 덱에서 짓는다. 세 쪽의 꼴도 함께 본다.
// stage 의 공개 면은 부트 값을 읽는 함수를 드러내지 않으므로 그 파일(boot.wire.ts)을 직접 부른다.
// build/ 없이 소스의 buildGeneration 을 이 프로세스에서 부른다. 시험이 만드는 것은 모두 리포 밖 임시 폴더에 둔다.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openDeck } from '../../src/apps/decks.server.ts';
import { presenterDeck, type OpenDeckJson, type PresenterDeckJson as CatalogPresenterDeckJson } from '../../src/slices/deck-catalog/index.server.ts';
import { deckReferences } from '../../src/slices/deck-editing/index.server.ts';
import { segmentReference } from '../../src/slices/deck-editing/segment-reference.client.ts';
import { requestPath, validateRequest } from '../../src/slices/requests/index.ts';
import { slideRequests } from '../../src/slices/requests/index.server.ts';
import { positionOfPin } from '../../src/slices/requests/pin.client.ts';
import { eventsUrl, requestUrl } from '../../src/slices/requests/response.client.ts';
import type { DerivedMediaJson } from '../../src/slices/media/index.server.ts';
import { scanScenes } from '../../src/slices/scene-catalog/index.server.ts';
import {
	buildGeneration,
	comparisonResponse,
	createPresenterCards,
	playerDocument,
	presentDocument,
	presenterDocument,
	sceneMetasOf,
	type BuiltGenerationJson,
	type PlayerBootJson,
	type PresenterBootJson as WrittenPresenterBootJson,
	type PresenterDeckJson as BuildPresenterDeckJson
} from '../../src/slices/stage-build/index.server.ts';
import { readPresenterBoot, type PresenterBootJson as ReadPresenterBootJson } from '../../src/slices/presenter-view/index.ts';
import { PresenterDeck, PresenterUnopened } from '../../src/slices/presenter-view/boot.model.ts';
import type { BootJson } from '../../src/slices/stage/index.ts';
import { Boot, BootDeck, CaptureMode, DeckUnopened, PresentMode } from '../../src/slices/stage/boot.model.ts';
import { readBoot } from '../../src/slices/stage/boot.wire.ts';
import { LogicalCanvas, MediaHash } from '../../src/slices/stage/canvas.values.ts';
import { slideReference } from '../../src/slices/stage/slide-reference.client.ts';
import { requestBody, seenSpot } from '../../src/slices/stage/request-desk.client.ts';
import { savedUrl } from '../../src/slices/stage/request-follow.client.ts';
import { objectPlace } from '../../src/slices/stage/request-marks.client.ts';
import { expandDeck } from '../../src/slices/timeline/index.ts';
import { copyExampleContent, HUB, quietLog, tempDir } from '../helpers/build.ts';
import { HUB_THEME_CONTRACT } from '../helpers/theme.ts';

// 쓰는 쪽의 꼴이 읽는 쪽의 꼴에 대입된다. 한쪽만 고치면 svelte-check 가 여기서 실패한다
const written = (boot: PlayerBootJson): BootJson => boot;

// 발표자 보기의 부트 값: 서버가 쓰는 꼴이 발표자 보기가 읽는 꼴에, 덱 모음이 지은 노트의 꼴이 서버가 받는 꼴에 대입된다
const presenterWritten = (boot: WrittenPresenterBootJson): ReadPresenterBootJson => boot;
const notesHanded = (deck: CatalogPresenterDeckJson): BuildPresenterDeckJson => deck;

// 파생본 표는 media 의 창구가 짓고 배선이 stage-build 에 넘긴다. 두 슬라이스가 꼴을 따로 적으므로 여기서 대입되는지 본다
const handed = (table: DerivedMediaJson): Parameters<typeof playerDocument>[0]['derived'] => table;

const VIDEO = 'a'.repeat(64);
const PLAY = 'b'.repeat(64);
const POSTER = 'c'.repeat(64);
const STILL = 'd'.repeat(64);
const OTHER = 'e'.repeat(64);
const DERIVED: DerivedMediaJson = [
	{ original: VIDEO, play: PLAY, poster: POSTER },
	{ original: STILL, play: null, poster: POSTER }
];

const hashOf = (hex: string): MediaHash => {
	const hash = MediaHash.parse(hex);
	if (!(hash instanceof MediaHash)) throw new Error(`해시가 아니다: ${hex}`);
	return hash;
};

const BOOT = /<script type="application\/json" id="ph-boot">([\s\S]*?)<\/script>/;

let content: { root: string; cleanup(): Promise<void> };
let cache: { dir: string; cleanup(): Promise<void> };
let built: BuiltGenerationJson;

beforeAll(async () => {
	content = await copyExampleContent();
	await mkdir(join(content.root, 'decks/broken'));
	await writeFile(join(content.root, 'decks/broken/deck.json'), '{ "v": 1, ');
	cache = await tempDir('ph-contract-boot-');
	const result = await buildGeneration({ hubRoot: HUB, contentRoot: content.root, cacheDir: cache.dir }, scanScenes, HUB_THEME_CONTRACT, quietLog);
	if (!result.ok) throw new Error(`빌드가 거절됐다: ${JSON.stringify(result.errors.map((e) => [e.rule, e.scene]))}`);
	built = { dir: result.dir, manifest: result.manifest, themeErrors: result.themeErrors };
}, 180_000);

afterAll(async () => {
	await content?.cleanup();
	await cache?.cleanup();
});

const open = (id: string): Promise<OpenDeckJson> =>
	openDeck({ contentRoot: content.root, id, scenes: sceneMetasOf({ generation: built, lastBuild: null }) });

/** 문서에 실린 부트 값의 글 */
const bootText = (html: string): string => {
	const found = BOOT.exec(html);
	if (found === null) throw new Error('문서에 부트 값이 없다');
	return found[1] ?? '';
};

const readFrom = (html: string, mode: string): Boot => {
	const read = readBoot(bootText(html), `https://hub.test/decks/demo/${mode}`);
	if (!(read instanceof Boot)) throw new Error(`플레이어가 부트 값을 받지 않는다: ${read.fields.map((f) => f.text).join(', ')}`);
	return read;
};

describe('플레이어 문서의 부트 값 계약', () => {
	it('쓰는 쪽의 꼴이 읽는 쪽의 꼴에 대입된다', () => {
		expect([typeof written, typeof presenterWritten, typeof notesHanded]).toEqual(['function', 'function', 'function']);
	});

	it('한 자리만 찍는 캡처 문서에만 첫 자리를 싣는다', async () => {
		const doc = { generation: built, opened: await open('demo'), derived: [] };
		for (const at of [0, 7]) {
			const html = await playerDocument({ ...doc, mode: 'capture', captureAt: at });
			const mode = readFrom(html, 'capture').mode;
			expect(mode instanceof CaptureMode && mode.onlyAt?.value).toBe(at);
		}
		expect(bootText(await playerDocument({ ...doc, mode: 'capture' }))).not.toContain('captureAt');
		expect(bootText(await playerDocument({ ...doc, mode: 'present', captureAt: 2 }))).not.toContain('captureAt');
	});

	it('라이브 발표 문서만 이 덱의 입력 판을 싣고 판이 없는 옛 문서도 읽는다', async () => {
		const opened = await open('demo');
		const doc = { generation: built, opened, derived: handed(DERIVED), presenterDeck: presenterDeck(opened) };
		const input = 'abcdef01'.repeat(8);
		const live = readFrom(await playerDocument({ ...doc, mode: 'present', input }), 'present');
		expect(live.input?.text).toBe(input);
		if (!(live.mode instanceof PresentMode) || !(live.mode.deck instanceof BootDeck)) throw new Error('발표 덱이 없다');
		expect(live.mode.deck.screen).toBeNull();
		expect(readFrom(await playerDocument({ ...doc, presenterDeck: null, mode: 'present' }), 'present').input).toBeNull();
		expect(readFrom(await playerDocument({ ...doc, mode: 'capture', input }), 'capture').input).toBeNull();
	});

	it('작업 공간 두 창의 화면 서명은 노트만 고치면 같고, 첫 자리를 둔 채 다른 구간을 바꾸면 달라진다', async () => {
		const opened = await open('demo');
		if (!opened.ok) throw new Error('예제 덱을 열지 못했다');
		const generations = { generation: built, lastBuild: null };
		const derived = handed(DERIVED);
		const base = '/w/draft/decks/demo';
		const audience = async (source: OpenDeckJson) => {
			const response = await presentDocument({ generations, opened: source, derived, presenterDeck: presenterDeck(source) });
			const boot = readFrom(await response.text(), 'present');
			expect(boot.input).toBeNull();
			if (!(boot.mode instanceof PresentMode) || !(boot.mode.deck instanceof BootDeck)) throw new Error('발표 덱이 없다');
			return boot.mode.deck.screen?.text;
		};
		const view = await presenterDocument({
			generations, opened, deck: presenterDeck(opened), frame: base + '/card', tag: '"' + 'a'.repeat(64) + '"',
			thumbnails: { id: 'demo', path: base + '/thumbnails' }, source: { derived }
		});
		const read = readPresenterBoot(bootText(await view.text()), 'https://hub.test' + base + '/presenter');
		if (!(read instanceof PresenterDeck)) throw new Error('발표자 덱이 없다');
		const screen = read.source?.screen;
		expect(screen).toMatch(/^[0-9a-f]{64}$/);
		expect(await audience(opened)).toBe(screen);
		const segments = opened.deck.segments.map((s) => ({
			...s, notes: '다른 대사', beats: s.beats.map((b) => ({ ...b, notes: '다른 대사' }))
		}));
		expect(await audience({ ...opened, deck: { ...opened.deck, segments } })).toBe(screen);
		const reordered = [...segments.slice(0, 1), ...segments.slice(1).reverse()];
		expect(await audience({ ...opened, deck: { ...opened.deck, segments: reordered } })).not.toBe(screen);
	});

	it.each([['라이브', undefined, '/decks/demo/edit'], ['실험', 'draft', '/w/draft/decks/demo/edit']])(
		'%s의 발표 화면이 복사하는 에이전트용 주소는 편집기가 복사하는 글과 같다',
		async (_, workspace, page) => {
			const opened = await open('demo');
			if (!opened.ok) throw new Error('예제 덱을 열지 못했다');
			const sceneMetas = sceneMetasOf({ generation: built, lastBuild: null });
			const references = deckReferences(opened, sceneMetas, { page, workspace });
			const read = readFrom(await playerDocument({ generation: built, mode: 'present', opened, derived: [], references }), 'present').mode;
			if (!(read instanceof PresentMode && read.deck instanceof BootDeck && read.deck.references)) throw new Error('에이전트용 주소가 없다');
			const { deck } = opened;
			for (const [index, segment] of deck.segments.entries()) {
				const view = { deck, segment, chosen: [segment.id], workspace, generation: { id: '', player: '', scenes: {}, themes: {}, sceneMetas } };
				const edited = segmentReference(view, 'https://hub.test' + page);
				expect(slideReference(read.deck.references, { seenSegment: index, seenBeat: 0 }, 'https://hub.test')).toBe(edited);
			}
			expect(read.deck.references.slides).toHaveLength(deck.segments.length);
			expect(slideReference(read.deck.references, { seenSegment: deck.segments.length, seenBeat: 0 }, 'https://hub.test')).toBeNull();
			// 덱을 열지 못했으면 주소도 없고, 찍는 문서에는 싣지 않는다
			expect(deckReferences(await open('broken'), sceneMetas, { page })).toBeUndefined();
			expect(bootText(await playerDocument({ generation: built, mode: 'capture', opened, derived: [], references }))).not.toContain('references');
		}
	);

	it.each([['라이브', undefined, '/api/requests'], ['실험', 'draft', '/api/w/draft/requests']])(
		'%s의 발표 화면이 남기는 요청은 저장할 때의 검사를 지나고, 편집기에서 같은 멈춤점과 번호를 가리킨다',
		async (_, workspace, url) => {
			const opened = await open('demo');
			if (!opened.ok) throw new Error('예제 덱을 열지 못했다');
			const { deck } = opened;
			const metas = sceneMetasOf({ generation: built, lastBuild: null });
			const requests = slideRequests(deck.id, workspace);
			const read = readFrom(await playerDocument({ generation: built, mode: 'present', opened, derived: [], requests }), 'present').mode;
			if (!(read instanceof PresentMode && read.deck instanceof BootDeck && read.deck.requests)) throw new Error('요청을 남기는 곳이 없다');
			const plan = expandDeck(JSON.parse(JSON.stringify(deck)), metas);
			if ('errors' in plan) throw new Error('덱을 펴지 못했다');
			const editor = {
				workspace, deck, segment: null, target: null, generation: { id: '', sceneMetas: metas }, preview: null, savedTag: null
			};
			const catalog = { workspace: workspace ?? null, decks: [deck], scenes: [], items: [], sets: [], themes: [] };
			const id = '83581f51-61ad-4ac4-b882-201a8342c816';
			expect(savedUrl(read.deck.requests, id)).toBe(requestUrl('', workspace ?? null, { deck: deck.id, id }));
			expect([read.deck.requests.url.path, read.deck.requests.events.path, read.deck.requests.ask.text]).toEqual([url, eventsUrl('', workspace ?? null), requests.ask]);
			const canvas = LogicalCanvas.parse(plan.canvas.w, plan.canvas.h);
			if (!(canvas instanceof LogicalCanvas)) throw new Error('캔버스가 아니다');
			const picked = objectPlace({
				name: '막대', id: 'b1', data: { value: '3' }, from: '/title', named: true, rect: { x: 10.5, y: 20, w: 30, h: 40 },
				code: { file: 'scenes/demo/index.ts', line: 7, nth: 2, of: 3, by: [{ file: 'hub/kit.ts', line: 9 }] }
			}, { x: 20, y: 30 }, canvas);
			if (picked === null) throw new Error('캔버스 밖이다');
			for (const [at, stop] of plan.stops.entries()) {
				const seenBeat = at - plan.stops.findIndex(({ segment }) => segment === stop.segment);
				const position = { seenSegment: stop.segment, seenBeat, seenId: plan.segments[stop.segment].id, seenProgress: stop.progress };
				const spot = seenSpot(position);
				const body = JSON.parse(requestBody(read.deck.requests.deck.text, { spot, text: '① 을 키워 줘', marks: [{ n: 1, ...picked }] }));
				const file = requestPath(body.deck, id) ?? '';
				const request = { id, at: '2026-12-27T00:00:00.000Z', status: 'open', target: body.target, text: body.text };
				const checked = validateRequest(workspace ?? null, file, request, catalog);
				if (!checked.ok) throw new Error(JSON.stringify(checked.issues));
				expect(positionOfPin(editor, checked.value.target)).toEqual({ segment: deck.segments[stop.segment].id, beat: seenBeat });
				// 번호로 가리킨 자리와 물체의 자료가 그대로 남는다
				expect(checked.value.target).toMatchObject({ marks: [{ n: 1, region: picked.region, object: picked.object }] });
			}
			// 덱을 열지 못했거나 찍는 문서면 싣지 않는다
			expect(bootText(await playerDocument({ generation: built, mode: 'present', opened: await open('broken'), derived: [], requests }))).not.toContain('requests');
			expect(bootText(await playerDocument({ generation: built, mode: 'capture', opened, derived: [], requests }))).not.toContain('requests');
		}
	);

	it.each([
		['줄바꿈', 'first\r\nhalf', '"first\\r\\nhalf"', 'first%0D%0Ahalf'],
		['이어진 빈칸', 'a  b', '"a  b"', 'a%20%20b'],
		// 주소로 적을 수 없는 id 다. 닮은 글자로 바꾸면 그 글자를 id 로 가진 다른 구간이 열린다
		['짝 없는 서로게이트', 'a\ud800', '"a\\ud800"', '']
	])('구간 id 에 %s이 있어도 발표 화면이 열리고, 복사한 글의 id 로 그 구간을 찾는다', async (_, id, written, encoded) => {
		const opened = await open('demo');
		if (!opened.ok) throw new Error('예제 덱을 열지 못했다');
		const lines = structuredClone(opened);
		lines.deck.title = '규칙은\n전체를 모른다';
		lines.deck.segments[0].id = id;
		const references = deckReferences(lines, sceneMetasOf({ generation: built, lastBuild: null }), { page: '/decks/demo/edit' });
		const read = readFrom(await playerDocument({ generation: built, mode: 'present', opened, derived: [], references }), 'present').mode;
		if (!(read instanceof PresentMode && read.deck instanceof BootDeck && read.deck.references)) throw new Error('에이전트용 주소가 없다');
		const copied = slideReference(read.deck.references, { seenSegment: 0, seenBeat: 1 }, 'https://hub.test');
		expect(copied?.split('\n')).toEqual([
			'덱 「규칙은 전체를 모른다」 (decks/demo/deck.json)',
			expect.stringMatching(/^- 1번 「.+」 · 컴포넌트 .+ · segments\[0\] · id "/),
			`  https://hub.test/decks/demo/edit?segment=${encoded}&beat=1`,
			''
		]);
		expect(copied).toContain(` · id ${written}\n`);
		expect(JSON.parse(written)).toBe(id);
	});

	it('지금·다음 카드에 발표자 문서를 만들 때의 세대와 덱, 파생본을 함께 고정한다', async () => {
		const opened = await open('pages');
		if (!opened.ok) throw new Error('예제 덱을 열지 못했다');
		const segment = opened.deck.segments[0].id;
		const picture = 'e'.repeat(64);
		const cards = createPresenterCards();
		const input = 'abcdef01'.repeat(8);
		const tag = '"' + 'c'.repeat(64) + '"';
		const screen = 'd'.repeat(64);
		const path = '/decks/pages/card';
		const never = async (): Promise<Response> => { throw new Error('최신 덱을 다시 열었다'); };
		const presenter = await presenterDocument({
			generations: { generation: built, lastBuild: null }, opened, deck: presenterDeck(opened),
			requestPictures: () => ({ [segment]: picture }),
			frame: path, tag, thumbnails: { id: 'pages', path: '/decks/pages/thumbnails' }, source: { input, screen, derived: handed(DERIVED), cards }
		});
		const text = bootText(await presenter.text());
		const url = 'https://hub.test/decks/pages/presenter';
		expect(JSON.parse(text)).toMatchObject({ frame: path + '?input=' + input, tag, screen });
		expect(readBoot(text, url)).toBeInstanceOf(Boot);
		const read = readPresenterBoot(text, url);
		expect(read instanceof PresenterDeck && read.source).toMatchObject({ tag, screen });
		expect(read instanceof PresenterDeck && read.requestPictures?.get(segment)).toBe(picture);
		const expected = await playerDocument({ generation: built, mode: 'capture', opened, derived: handed(DERIVED) });
		for (const response of await Promise.all([cards.serve(path, [input], never), cards.serve(path, [input], never)])) {
			expect(response.status).toBe(200);
			expect(response.headers.get('cache-control')).toBe('no-store');
			expect(await response.text()).toBe(expected);
		}
		expect((await cards.serve('/decks/demo/card', [input], never)).status).toBe(409);
		expect((await createPresenterCards().serve(path, [input], never)).status).toBe(409);
		for (const inputs of [[''], [input, input], ['bad']]) expect((await cards.serve(path, inputs, never)).status).toBe(400);
	});

	it('발표 사본, 서명 없는 덱과 노트 판 확인은 요청 그림을 만들지 않는다', async () => {
		const opened = await open('pages');
		const page = {
			generations: { generation: built, lastBuild: null }, opened, deck: presenterDeck(opened),
			frame: '/decks/pages/card', tag: '"' + 'c'.repeat(64) + '"',
			thumbnails: { id: 'pages', path: '/decks/pages/thumbnails' }, source: { derived: [] },
			requestPictures: (): never => { throw new Error('요청 그림을 만들었다'); }
		};
		const copy = { ...page, frame: page.frame + '?copy=one', thumbnails: { ...page.thumbnails, copy: 'one' } };
		for (const doc of [copy, { ...page, tag: undefined }]) {
			const text = bootText(await (await presenterDocument(doc)).text());
			expect(JSON.parse(text)).not.toHaveProperty('requestPictures');
		}
		const head = await presenterDocument({ ...page, head: true });
		expect(head.headers.get('x-presenter-tag')).toBe(page.tag);
		expect(await head.text()).toBe('');
	});

	it('최근 32판을 넘기면 가장 오래된 카드만 거두고 판을 생략한 요청만 지금 덱을 연다', async () => {
		const cards = createPresenterCards();
		const path = '/decks/pages/card';
		const latest = async () => new Response('지금 덱');
		const version = (i: number) => String(i).padStart(64, '0');
		for (let i = 0; i <= 32; i++) cards.remember(path + '?input=' + version(i), String(i));
		const expired = await cards.serve(path, [version(0)], latest);
		expect(expired.status).toBe(409);
		expect(expired.headers.get('cache-control')).toBe('no-store');
		expect(await expired.text()).toContain('ph-card-expired');
		expect(await (await cards.serve(path, [version(1)], latest)).text()).toBe('1');
		expect(await (await cards.serve(path, [version(32)], latest)).text()).toBe('32');
		expect(await (await cards.serve(path, [], latest)).text()).toBe('지금 덱');
	});

	it('노트가 있는 예제 덱(pages)의 발표자 보기 문서를 발표자 보기가 받고, 정지 자리마다의 노트가 덱과 같다', async () => {
		const opened = await open('pages');
		expect(opened.ok, JSON.stringify(opened)).toBe(true);
		if (!opened.ok) return;
		const deck = presenterDeck(opened);
		const res = await presenterDocument({ generations: { generation: built, lastBuild: null }, opened, deck, frame: '/decks/pages/card', thumbnails: { id: 'pages', path: '/decks/pages/thumbnails' }, source: { derived: [] } });
		const read = readPresenterBoot(bootText(await res.text()), 'https://hub.test/decks/pages/presenter');
		if (!(read instanceof PresenterDeck)) throw new Error('발표자 보기가 부트 값을 받지 않는다');
		expect(read.title.text).toBe(opened.deck.title);
		expect(read.frame.href).toBe('https://hub.test/decks/pages/card');
		expect(read.stops.map((s) => [s.segment.value, s.beat.value, s.notes?.text ?? null, s.beatNotes?.text ?? null])).toEqual(
			(deck?.stops ?? []).map((s) => [s.segment, s.beat, s.notes, s.beatNotes])
		);
		const plan = expandDeck(JSON.parse(JSON.stringify(opened.deck)), sceneMetasOf({ generation: built, lastBuild: null }));
		if ('errors' in plan) throw new Error('덱을 펴지 못했다');
		expect(read.stops.map((stop) => stop.anchor)).toEqual(
			plan.stops.map((stop) => ({ id: plan.segments[stop.segment].id, progress: stop.progress }))
		);
		// 멈춤점 노트가 그 멈춤점에서만 실린다
		expect(read.stops.some((s) => s.beatNotes?.text.startsWith('칼럼의 첫 쪽에서') === true)).toBe(true);
	});

	it('발표자 보기 문서의 그림 주소는 그 문서의 세대와 견주기가 내는 입력을 싣고, 발표자 보기와 무대가 모두 받는다', async () => {
		const opened = await open('pages');
		const generations = { generation: built, lastBuild: null };
		const written = async (path: string, derived: DerivedMediaJson): Promise<string> => bootText(await (await presenterDocument({
			generations, opened, deck: presenterDeck(opened), frame: '/decks/pages/card', thumbnails: { id: 'pages', path }, source: { derived: handed(derived) }
		})).text());
		const text = await written('/w/draft/decks/pages/thumbnails', DERIVED);
		const read = readPresenterBoot(text, 'https://hub.test/w/draft/decks/pages/presenter');
		if (!(read instanceof PresenterDeck) || read.pictures === null) throw new Error('발표자 보기가 그림 주소를 받지 않는다');
		const address = new URL(read.pictures.of(3));
		expect(address.origin + address.pathname).toBe('https://hub.test/w/draft/decks/pages/thumbnails/3');
		// 견주기의 자리 수 응답이 내는 입력과 같은 값이어야 썸네일이 그 문서의 판만 낸다
		const stops = await comparisonResponse(generations, 'pages', new URLSearchParams(), 'stops', {
			open: async () => ({ opened, derived: handed(DERIVED) }),
			expand: (deck) => expandDeck(deck, sceneMetasOf(generations))
		});
		expect(Object.fromEntries(address.searchParams)).toEqual({ generation: built.manifest.id, comparison: (await stops.json()).input });
		expect(await written('/w/draft/decks/pages/thumbnails', [])).not.toBe(text);
		// 플레이어 문서는 어느 모드든 무대가 먼저 부트 값을 읽는다
		expect(readBoot(text, 'https://hub.test/w/draft/decks/pages/presenter')).toBeInstanceOf(Boot);
	});

	it('열지 못한 덱의 발표자 보기 문서는 덱 파일에서 찾은 것을 그대로 싣는다', async () => {
		const opened = await open('broken');
		expect(opened.ok).toBe(false);
		if (opened.ok) return;
		const res = await presenterDocument({ generations: { generation: built, lastBuild: null }, opened, deck: null, frame: '/decks/broken/card', thumbnails: { id: 'broken', path: '/decks/broken/thumbnails' }, source: { derived: [] } });
		const read = readPresenterBoot(bootText(await res.text()), 'https://hub.test/decks/broken/presenter');
		if (!(read instanceof PresenterUnopened)) throw new Error('열지 못한 덱을 실은 부트 값이 아니다');
		expect(read.issues.map((i) => ({ rule: i.rule.text, path: i.path.text, message: i.message.text }))).toEqual(opened.errors);
	});

	it.each(['present', 'capture'] as const)('예제 덱을 연 %s 문서의 부트 값을 플레이어가 받고, 세대·장면·테마가 같다', async (mode) => {
		const opened = await open('demo');
		expect(opened.ok, JSON.stringify(opened)).toBe(true);
		if (!opened.ok) return;
		const boot = readFrom(await playerDocument({ generation: built, mode, opened, derived: handed(DERIVED) }), mode);
		expect(boot.mode).toBeInstanceOf(mode === 'present' ? PresentMode : CaptureMode);
		// 서버가 고른 파생본: 재생용이 있는 원본은 그 파생본을, 없는 원본과 표에 없는 원본은 원본을 쓴다
		expect([VIDEO, STILL, OTHER].map((hex) => boot.derived.playable(hashOf(hex)).hex)).toEqual([PLAY, STILL, OTHER]);
		const read = boot.mode;
		if (!(read instanceof PresentMode || read instanceof CaptureMode) || !(read.deck instanceof BootDeck)) {
			throw new Error('덱을 실은 모드가 아니다');
		}
		const deck = read.deck;
		const { id, themes } = built.manifest;
		// 그 덱의 구간이 쓰는 장면만 싣는다
		const used = new Set(opened.deck.segments.map(({ scene }) => scene));
		const scenes = Object.fromEntries(Object.entries(built.manifest.scenes).filter(([scene]) => used.has(scene)));
		expect(Object.keys(scenes).length).toBeLessThan(Object.keys(built.manifest.scenes).length);
		expect(deck.generation.text).toBe(id);
		expect(deck.source.deck).toEqual(opened.deck);
		expect(deck.source.sceneMetas).toEqual({
			scenes: sceneMetasOf({ generation: built, lastBuild: null }).scenes.filter((meta) => used.has(meta.id))
		});
		const file = (path: string): string => `https://hub.test/g/${id}/${path}`;
		expect(deck.scenes.scenes.map((s) => [s.name.text, s.js.href, s.css.map((c) => c.href)]).sort()).toEqual(
			Object.entries(scenes)
				.map(([scene, f]) => [scene, file(f.js), f.css.map(file)])
				.sort()
		);
		expect(deck.themes.themes.map((t) => [t.name.text, t.css.href, t.fonts.map((f) => f.href)]).sort()).toEqual(
			Object.entries(themes)
				.map(([theme, f]) => [theme, file(f.css), f.fonts.map(file)])
				.sort()
		);
		// 덱이 쓰는 장면은 모두 세대에 있다
		expect(deck.scenes.scenes.map((s) => s.name.text)).toEqual(expect.arrayContaining(['pan-board', 'title']));
	});

	it('쪽 틀을 켠 예제 덱(pages)을 연 문서의 부트 값이 덱의 pageFrame 과 구간의 source·pageFrame 을 그대로 싣는다', async () => {
		const opened = await open('pages');
		expect(opened.ok, JSON.stringify(opened)).toBe(true);
		if (!opened.ok) return;
		const boot = readFrom(await playerDocument({ generation: built, mode: 'present', opened, derived: [] }), 'present');
		const read = boot.mode;
		if (!(read instanceof PresentMode) || !(read.deck instanceof BootDeck)) throw new Error('덱을 실은 모드가 아니다');
		expect(read.deck.source.deck).toEqual(opened.deck);
		// 플레이어는 이 값을 그대로 펴므로, 쪽 틀의 열쇠가 빠지면 쪽 번호와 출처 줄이 그려지지 않는다
		expect(read.deck.source.deck).toMatchObject({
			pageFrame: true,
			segments: [{ id: 'cover', pageFrame: false }, { id: 'part' }, { id: 'life', source: expect.stringContaining('Scientific American') }, {}, {}, {}, {}, {}, {}]
		});
	});

	it.each(['present', 'capture'] as const)('열지 못한 덱의 %s 문서는 덱 파일에서 찾은 것을 그대로 싣는다', async (mode) => {
		const opened = await open('broken');
		expect(opened.ok).toBe(false);
		if (opened.ok) return;
		const boot = readFrom(await playerDocument({ generation: built, mode, opened, derived: [] }), mode);
		const read = boot.mode;
		if (!(read instanceof PresentMode || read instanceof CaptureMode) || !(read.deck instanceof DeckUnopened)) {
			throw new Error('열지 못한 덱을 실은 모드가 아니다');
		}
		expect(read.deck.issues.map((i) => ({ rule: i.rule.text, path: i.path.text, message: i.message.text }))).toEqual(opened.errors);
	});
});
