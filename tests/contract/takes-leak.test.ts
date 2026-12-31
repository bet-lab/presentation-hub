// 쓰지 않는 버전은 편집 화면 밖으로 나가지 않는다. 쓰지 않는 버전의 글·노트·이름·메모·매체·장면 이름에 서로 다른 표식을 심은 덱을 두고,
// 덱의 내용이 나가는 출구(tests/helpers/deck-exits.ts)를 하나씩 배선의 함수로 열어 답의 글에 표식이 없는지 본다. 출구가 덱을 싣기는
// 하는지도 덱 제목으로 함께 본다. 새 출구나 덱을 새로 여는 자리가 생기면 목록과 어긋나 실패한다.
// build/ 없이 소스의 빌드를 이 프로세스에서 부른다. 만드는 것은 모두 리포 밖 임시 폴더에 둔다.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as deckOpeners from '../../src/apps/decks.server.ts';
import * as versionOpeners from '../../src/apps/deck-version.server.ts';
import * as lookOpeners from '../../src/apps/look-picture.server.ts';
import * as mediaOpeners from '../../src/apps/open-deck.server.ts';
import * as printOpeners from '../../src/apps/cli/print-deck.ts';
import { bakePorts } from '../../src/apps/cli/bake-ports.ts';
import { card, present, presenter } from '../../src/apps/hub-server/compose.ts';
import { compareCommits } from '../../src/slices/content-landing/experiment-compare.server.ts';
import { deckReviewApi, keptDeck, reopenedDeck, type DeckJson, type SceneCodes } from '../../src/slices/deck-editing/index.server.ts';
import { lookName, pictureUrl, shownTake } from '../../src/slices/deck-editing/picture-look.client.ts';
import { openMediaShelf } from '../../src/slices/media/index.server.ts';
import { previewDeck, scanScenes } from '../../src/slices/scene-catalog/index.server.ts';
import { buildDeck } from '../../src/slices/stage-build/bake-command.server.ts';
import {
	buildGeneration, comparisonResponse, createPresenterCards, embedTestPage, playerDocument, sceneMetasOf, thumbnailSource,
	type ComparisonPorts, type GenerationsJson
} from '../../src/slices/stage-build/index.server.ts';
import { drawnScene, expandDeck } from '../../src/slices/timeline/index.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { loadRepo } from '../architecture/source-files.ts';
import { HUB, quietLog, tempDir } from '../helpers/build.ts';
import { contentRepo, type ContentRepo } from '../helpers/content-repo.ts';
import { DECK_EXITS, DECK_OPENED_AT, DECK_READERS, type DeckExit } from '../helpers/deck-exits.ts';
import { sceneSvelte, sceneTs } from '../helpers/pinned.ts';
import { HUB_THEME_CONTRACT } from '../helpers/theme.ts';

const ID = 'marked';
/** 덱의 제목. 출구가 이 덱을 실었다는 표시다 */
const SEEN = '보이는 덱 제목';
/** 쓰는 버전의 매체. 예제의 그림이다 */
const PICTURE = '9a04f0d0027a98b9717c5a27a61fdf16320f3ee550c3dbeb093bc268de8a73dc';

/** 쓰지 않는 버전에만 있는 값. 새면 어느 것인지 이름으로 안다 */
const HIDDEN = {
	글: 'leak-prop-text', 노트: 'leak-segment-notes', '멈춤점 노트': 'leak-beat-notes', 출처: 'leak-source',
	이름: 'leak-take-name', 메모: 'leak-take-why', 짝: 'leak-take-pair', id: 'leak-take-id', 매체: 'f0'.repeat(32), '덧씌운 글': 'leak-adjust-text',
	장면: 'leak-scene', 커밋: 'c0'.repeat(20), '묶은 장면의 커밋': 'd0'.repeat(20), '모르는 장면의 칸': 'leak-field',
	'쓰는 버전의 이름': 'leak-used-name', '쓰는 버전의 메모': 'leak-used-why', '쓰는 버전의 짝': 'leak-used-pair', '쓰는 버전의 id': 'leak-used-id'
};

const excluded = {
	id: 'private-slide', skip: true, scene: 'pan-board', sceneVersion: 1, seed: 3,
	props: { title: 'private-title', steps: ['하나', '둘'], clip: 'media:' + 'e1'.repeat(32), caption: '설명' },
	notes: 'private-note', beats: [{ at: 0.5, notes: 'private-beat' }, { at: 1 }]
};

const marked = (id: string, over: { title?: string; hidden?: string; old?: string } = {}) => ({
	v: 1, id, title: SEEN, canvas: { w: 1280, h: 720 }, theme: 'default', pageFrame: true,
	segments: [
		{
			id: 'cover', scene: 'title', sceneVersion: 1, seed: 1, props: { title: over.title ?? '쓰는 글' }, beats: [], notes: '쓰는 노트',
			takes: [
				{ id: HIDDEN['쓰는 버전의 id'], name: HIDDEN['쓰는 버전의 이름'], why: HIDDEN['쓰는 버전의 메모'], pair: HIDDEN['쓰는 버전의 짝'], use: true },
				{
					id: HIDDEN.id, name: HIDDEN.이름, why: HIDDEN.메모, pair: HIDDEN.짝, made: '2026-12-24', at: HIDDEN.커밋,
					scene: 'title', sceneVersion: 1, seed: 2, props: { title: over.hidden ?? HIDDEN.글 }, notes: HIDDEN.노트, source: HIDDEN.출처,
					beats: [], adjust: [{ at: '/title', text: HIDDEN['덧씌운 글'], size: 40 }]
				},
				{
					id: 'steps', name: '차례', scene: 'pan-board', sceneVersion: 1, seed: 3,
					props: { title: '차례', steps: ['하나', '둘'], clip: 'media:' + HIDDEN.매체, caption: '설명' },
					beats: [{ at: 0.5, notes: HIDDEN['멈춤점 노트'] }, { at: 1 }]
				},
				{
					id: 'gone', name: '없는 장면', at: HIDDEN.커밋, scene: HIDDEN.장면, sceneVersion: 1, seed: 4,
					props: { [HIDDEN['모르는 장면의 칸']]: '값' }, beats: []
				},
				{
					id: 'pinned', name: '묶은 장면', scene: HIDDEN.장면 + '@' + HIDDEN['묶은 장면의 커밋'], sceneVersion: 1, seed: 5, props: {}, beats: []
				},
				// 장면을 그 뒤에 고쳐서 세대가 이 커밋의 코드도 함께 짓는다
				...(over.old ? [{
					id: 'old', name: '옛 코드', at: over.old, scene: 'edited', sceneVersion: 1, seed: 6, props: { title: '옛 글' }, beats: []
				}] : [])
			]
		},
		excluded,
		{ id: 'last', scene: 'full-image', sceneVersion: 3, seed: 1, props: { image: 'media:' + PICTURE, caption: '쓰는 그림', fit: 'whole', zoom: 1, centerX: 0.5, centerY: 0.5 }, beats: [] }
	]
});

/** 쓰지 않는 버전에 잘못이 있어 열지 못하는 덱. 까닭에도 그 버전의 내용을 옮기지 않는다 */
const refused = () => {
	const deck = marked('refused');
	const [first, , last] = deck.segments;
	if (!('takes' in first)) throw new Error('표지에 버전이 없습니다.');
	const takes = (first.takes ?? []).map((take) => take.id === HIDDEN.id ? { ...take, props: { [HIDDEN.글]: HIDDEN.글 }, at: undefined } : take);
	return { ...deck, segments: [{ ...first, takes }, last] };
};

let content: ContentRepo;
let cache: { dir: string; cleanup(): Promise<void> };
let current: GenerationsJson;
let commits: { before: string; after: string };
/** 쓰지 않는 버전이 부른 옛 장면의 커밋. 세대에는 이 커밋의 코드로 지은 장면이 있다 */
let old: string;

const commit = async (files: Record<string, string>) => {
	for (const [path, text] of Object.entries(files)) {
		await mkdir(dirname(join(content.root, path)), { recursive: true });
		await writeFile(join(content.root, path), text);
	}
	await content.git('add', '--all');
	await content.git('commit', '--quiet', '-m', '내용');
	return (await content.git('rev-parse', 'HEAD')).trim();
};
const put = (deck: { id: string }) => commit({ [`decks/${deck.id}/deck.json`]: JSON.stringify(deck, null, 2) });

beforeAll(async () => {
	content = await contentRepo();
	cache = await tempDir('ph-contract-leak-');
	old = await commit({ 'scenes/edited/scene.ts': sceneTs('edited'), 'scenes/edited/Scene.svelte': sceneSvelte('고치기 전') });
	await commit({ 'scenes/edited/Scene.svelte': sceneSvelte('고친 뒤') });
	const before = await put(marked(ID, { title: '앞서 쓰던 글', old }));
	commits = { before, after: await put(marked(ID, { hidden: HIDDEN.글 + '-고침', old })) };
	await put(refused());
	const built = await buildGeneration({ hubRoot: HUB, contentRoot: content.root, cacheDir: cache.dir }, scanScenes, HUB_THEME_CONTRACT, quietLog);
	if (!built.ok) throw new Error(JSON.stringify(built.errors.map((e) => [e.rule, e.scene])));
	current = { generation: { dir: built.dir, manifest: built.manifest, themeErrors: built.themeErrors }, lastBuild: null };
}, 300_000);

afterAll(async () => {
	await content?.cleanup();
	await cache?.cleanup();
});

const text = async (response: Promise<Response>): Promise<string> => {
	const answer = await response;
	const body = await answer.text();
	if (answer.status !== 200) throw new Error(`${answer.status} ${body}`);
	return body;
};

/** 편집 화면처럼 연 덱에서 첫 구간의 모습 하나를 골라, 허브가 찍을 문서까지 짓는다. take 가 없으면 쓰는 모습이다 */
async function lookPicture(id: string, take?: string, at?: string): Promise<string> {
	const scenes = sceneMetasOf(current);
	const generation = current.generation;
	if (generation === null) throw new Error('세대가 없다');
	const text = await content.git('show', `${at ?? 'HEAD'}:decks/${id}/deck.json`);
	const deck: DeckJson = JSON.parse(text);
	const [home] = deck.segments;
	const row = home.takes?.find((row) => row.id === take);
	const { manifest } = generation;
	const segment = row ? shownTake(home, row, (look) => drawnScene(look, { scenes: manifest.scenes, failedPins: manifest.failedPins ?? [] })) : home;
	if (!segment) throw new Error('지금 그릴 수 없는 버전이다');
	const look = lookName({ deck, generation: manifest }, { segment, index: 0 });
	const url = pictureUrl({ id }, { segment: home.id, beat: 0, look, ...(take === undefined ? {} : { take }), ...(at === undefined ? {} : { at }) });
	const shelf = openMediaShelf({ hubRoot: HUB, contentRoot: content.root }, { readCheckout });
	const source = await lookOpeners.openLookWithMedia(
		{ checkout: content.root, contentRoot: content.root, id }, new URL(url ?? '', 'http://hub').searchParams, current, shelf,
		(found, stop) => thumbnailSource(current, { deck: id, stop }, new URLSearchParams(), true, {
			open: async () => found, expand: (deck) => expandDeck(deck, scenes), preview: previewDeck, hashes: () => [], hasMedia: async () => true
		})
	);
	if ('status' in source) throw new Error(`${source.status} ${source.message}`);
	return JSON.stringify(source);
}

/** 출구마다 허브와 명령이 쓰는 배선으로 덱을 열고 나가는 글을 준다 */
function openExit(id: string): Record<DeckExit, () => Promise<string>> {
	const roots = { hubRoot: HUB, contentRoot: content.root };
	const shelf = openMediaShelf(roots, { readCheckout });
	const scenes = sceneMetasOf(current);
	const folder = { contentRoot: content.root, id, scenes };
	const page = { contentRoot: content.root, generations: current, id, shelf, base: '/decks/' + id };
	const ports: ComparisonPorts = {
		open: () => mediaOpeners.openDeckWithMedia(folder, shelf),
		inspection: () => mediaOpeners.openInspectionWithMedia(folder, shelf),
		openVersion: (_, commit) => versionOpeners.openVersionWithMedia({ ...folder, checkout: content.root, commit }, shelf),
		expand: (deck) => expandDeck(deck, scenes)
	};
	const compared = (view: 'capture' | 'stops', query = '') => text(comparisonResponse(current, id, new URLSearchParams(query), view, ports));
	const picture = async (query = '') => {
		const source = await thumbnailSource(current, { deck: id, stop: '0' }, new URLSearchParams(query), true, {
			...ports, preview: previewDeck, hashes: () => [], hasMedia: async () => true
		});
		if ('status' in source) throw new Error(source.message);
		return JSON.stringify(source);
	};
	const past = 'at=' + commits.before;
	const cards = createPresenterCards();
	const input = 'ab'.repeat(32);
	const framed = () => text(presenter(page, async () => ({ input, derived: [], cards })));
	return {
		present: () => text(present(page)),
		presenter: framed,
		'presenter-card': async () => {
			await framed();
			return text(cards.serve(page.base + '/card', [input], async () => { throw new Error('덱을 다시 열었다'); }));
		},
		card: () => text(card(page)),
		capture: () => compared('capture'),
		inspection: () => compared('capture', 'inspect=all&applied=1'),
		stops: () => compared('stops'),
		thumbnail: () => picture(),
		'version-capture': () => compared('capture', past),
		'version-stops': () => compared('stops', past),
		'version-thumbnail': () => picture(past),
		picture: () => lookPicture(id),
		'version-picture': () => lookPicture(id, undefined, commits.before),
		embed: async () => JSON.stringify(await embedTestPage({ testPages: true }, {
			current: async () => current, openDeck: (o) => deckOpeners.openDeck({ contentRoot: content.root, ...o }), deck: id, at: null,
			notFound: () => { throw new Error('시험용 페이지가 닫혀 있다'); }
		})),
		list: async () => JSON.stringify(await deckOpeners.listDecks(folder)),
		// 모든 덱의 슬라이드. 쓰지 않는 버전은 수만 적는다
		slides: async () => JSON.stringify(await deckOpeners.listSlides({ ...folder, generation: current.generation?.manifest.id })),
		'bake-input': async () => JSON.stringify(await mediaOpeners.openBakeDeck(folder)),
		'baked-file': async () => {
			const baked = await buildDeck({ ...roots, cacheDir: cache.dir }, id, bakePorts, async ({ sceneIds, media, data }) => ({ ok: true as const, sceneIds, media, data }));
			if (!baked.ok) throw new Error(JSON.stringify(baked.errors));
			return JSON.stringify(baked);
		},
		png: async () => {
			const source = await readFile(join(content.root, 'decks', id, 'deck.json'), 'utf8');
			const copy = await mediaOpeners.openPdfDeck({ ...folder, text: source }, shelf);
			if (current.generation === null) throw new Error('세대가 없다');
			return playerDocument({ generation: current.generation, mode: 'capture', ...copy });
		},
		pdf: async () => {
			const opened = await printOpeners.openPrintDeck({ ...roots, id, scenes });
			const download = await mediaOpeners.openPdfDeck(folder, shelf);
			if (current.generation === null) throw new Error('세대가 없다');
			return JSON.stringify(download) + JSON.stringify(opened) + await playerDocument({ generation: current.generation, mode: 'capture', ...opened });
		},
		// 검사는 쓰지 않는 버전에서 찾은 것을 이 기기의 명령에 알린다. 그려 보는 덱만 본다
		check: async () => {
			const { opened } = await printOpeners.openCheckedDeck({ ...roots, id, scenes });
			if (!opened.ok) throw new Error(JSON.stringify(opened.errors));
			return JSON.stringify(opened.deck);
		},
		review: async () => JSON.stringify(await compareCommits(
			content.root, { live: commits.before, head: commits.after },
			{ ...deckReviewApi(async () => scenes), build: async (_, paths) => ({ failed: false, settled: true, built: { now: '', next: '' }, scenes: paths.map(() => null) }) },
			{ use: async (paths) => paths.map(() => null), trial: true }
		)),
		// 보관하는 덱 파일과, 그것으로 다시 만든 덱이다
		final: async () => {
			const codes: SceneCodes = { commitOf: async () => commits.after, same: async (pairs) => pairs.map(() => true) };
			const file = await content.git('show', `HEAD:decks/${id}/deck.json`);
			const kept = await keptDeck({ id, text: file, head: commits.after, scenes: ['edited'] }, codes);
			if (!kept.ok) return kept.message;
			const again = await reopenedDeck({ text: kept.text, source: id, id: 'again', title: kept.title, head: commits.after }, codes, scenes);
			return JSON.stringify([kept, again]);
		}
	};
}

const LABELS: ReadonlySet<string> = new Set(['이름', 'id', '쓰는 버전의 이름', '쓰는 버전의 id']);
/** 답에 들어 있는 표식의 이름 */
const leaked = (answer: string): string[] =>
	Object.entries({ ...HIDDEN, '옛 장면의 커밋': old }).filter(([, value]) => answer.includes(value)).map(([name]) => name);

describe('쓰지 않는 버전', () => {
	it('덱 파일에는 표식이 모두 있고, 쓰지 않는 버전까지 여는 함수는 그것을 준다', async () => {
		const file = await readFile(join(content.root, 'decks', ID, 'deck.json'), 'utf8');
		expect(leaked(file)).toEqual([...Object.keys(HIDDEN), '옛 장면의 커밋']);
		const opened = await deckOpeners.openDeckWithTakes({ contentRoot: content.root, id: ID, scenes: sceneMetasOf(current) });
		expect(leaked(JSON.stringify(opened))).toEqual([...Object.keys(HIDDEN), '옛 장면의 커밋']);
	});

	it('세대에는 쓰지 않는 버전이 부른 옛 장면과, 짓지 못한 장면의 이름이 있다', () => {
		const { scenes, failedPins } = current.generation?.manifest ?? { scenes: {} };
		expect(Object.keys(scenes)).toContain('edited@' + old);
		expect(failedPins?.map(({ name }) => name)).toContain(`${HIDDEN.장면}@${HIDDEN['묶은 장면의 커밋']}`);
	});

	it.each(DECK_EXITS)('%s 로 새지 않는다', async (exit) => {
		const answer = await openExit(ID)[exit]();
		expect(answer).toContain(SEEN);
		if (exit === 'stops' || exit === 'version-stops') expect(JSON.parse(answer).sourceStops).toEqual([0, 4]);
		if (exit === 'inspection') {
			expect(answer).toContain(excluded.props.title);
			expect(answer).not.toContain(excluded.notes);
			expect(answer).not.toContain('private-beat');
		} else if (exit !== 'slides' && exit !== 'review') {
			for (const value of [excluded.id, excluded.props.title, excluded.notes, 'private-beat', 'e1'.repeat(32)]) {
				expect(answer.includes(value), value).toBe(false);
			}
		}
		// 실험을 견주는 화면은 어느 버전이 바뀌는지 말하려고 이름표만 받는다
		expect(leaked(answer).filter((name) => exit !== 'review' || !LABELS.has(name))).toEqual([]);
	});

	it('편집 화면이 고른 버전의 그림에는 그 버전의 모습만 있다', async () => {
		expect(leaked(await lookPicture(ID, 'steps'))).toEqual(['멈춤점 노트', '매체']);
		expect(leaked(await lookPicture(ID, 'old'))).toEqual(['옛 장면의 커밋']);
		expect(leaked(await lookPicture(ID, HIDDEN['쓰는 버전의 id']))).toEqual([]);
		await expect(lookPicture(ID, HIDDEN.id)).rejects.toThrow('지금 그릴 수 없는 버전이다');
		await expect(lookPicture(ID, 'pinned')).rejects.toThrow('컴포넌트나 테마를 찾을 수 없습니다.');
	});

	it('쓰지 않는 버전의 잘못으로 덱을 열지 못한 문서에도 그 내용이 없다', async () => {
		const exits = openExit('refused');
		for (const exit of ['present', 'presenter', 'card', 'capture', 'embed', 'list', 'bake-input'] as const) {
			const answer = await exits[exit]();
			expect(answer, exit).toContain('쓰지 않는 버전에 잘못이 있어');
			expect(leaked(answer), exit).toEqual([]);
		}
	});
});

it('덱을 여는 자리는 tests/helpers/deck-exits.ts 의 목록과 같다', () => {
	// 배선의 모듈에 여는 함수가 늘면 그 이름도 스스로 찾는다
	const wired = [deckOpeners, versionOpeners, mediaOpeners, printOpeners, lookOpeners].flatMap((module) => Object.keys(module)).filter((name) => /^(?:open|list)/.test(name));
	const openers = [...new Set([...DECK_READERS, ...wired])];
	const used = new Map<string, string[]>();
	for (const { path, text } of loadRepo()) {
		if (!/^src\/(?:apps|routes)\//.test(path) || !/\.(?:ts|svelte)$/.test(path) || path.endsWith('.test.ts')) continue;
		const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
		// 그 파일이 스스로 정한 함수는 부르는 쪽에서 센다
		const own = new Set([...code.matchAll(/^export (?:async )?(?:const|function) (\w+)/gm)].map(([, name]) => name));
		// 같은 이름의 창구 열쇠(openDeck: …)는 부르는 것이 아니다
		const found = openers.filter((name) => !own.has(name) && new RegExp(`\\b${name}\\b(?!\\s*:)`).test(code)).sort();
		if (found.length) used.set(path, found);
	}
	expect(Object.fromEntries([...used].sort(([a], [b]) => a < b ? -1 : 1))).toEqual(
		Object.fromEntries(Object.entries(DECK_OPENED_AT).sort(([a], [b]) => a < b ? -1 : 1))
	);
});
