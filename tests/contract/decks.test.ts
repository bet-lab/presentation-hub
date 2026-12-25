// 파일을 여는 deck-catalog와 저장·편집은 deck-editing의 같은 검사로 판정한다.
// timeline은 전달받은 JSON의 판·꼴·멈춤점 규칙을 따로 검사하므로 오류 이름과 자리까지 견준다.
// 구간 이동 전후에는 허브 메시지와 무대 양쪽을 거쳐 실제 전환의 짝과 경고를 확인한다.
// 덱과 장면 메타(decks/scenes.json)는 이 시험을 위해 지은 것이다. 시험이 만드는 것은 모두 리포 밖 임시 폴더에 둔다.
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openDeck, openDeckWithTakes } from '../../src/apps/decks.server.ts';
import type { FieldJson, SceneMetaListJson } from '../../src/slices/deck-catalog/index.server.ts';
import {
	applyEdit, duplicateDeck, formatDeck, openDeckText, validateDeck, withoutTakes, type DeckJson, type EditJson
} from '../../src/slices/deck-editing/index.ts';
import { deckMessage } from '../../src/slices/scene-catalog/index.ts';
import { readExpanderInput, readHubMessage, readPlan } from '../../src/slices/stage/index.ts';
import { expandDeck, type JsonValue } from '../../src/slices/timeline/index.ts';
import { tempDir } from '../helpers/build.ts';
import { REJECT_PATHS } from '../helpers/refused-decks.ts';

const DECKS = fileURLToPath(new URL('./decks/', import.meta.url));

/**
 * timeline 이 덱 하나만 보고 가르는 규칙. 구간 id 겹침(duplicate-segment-id)과 장면 칸(prop-field)은 덱을 여는
 * deck-editing 만 보고, 덱 id 와 폴더 이름의 비교와 JSON 글 읽기는 파일을 여는 쪽의 일이다
 */
const TIMELINE_RULES = new Set(['deck-shape', 'deck-version-newer', 'beat-order', 'beat-out-of-range', 'beat-at-range-start']);

const issueKey = (issue: { rule: string; path: string }): string => `${issue.rule} ${issue.path}`;

// 덱 id 꼴(deck-editing 의 DeckId 와 같다)
const DECK_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

let scenes: SceneMetaListJson;
let accept: { id: string; text: string }[];
let reject: { name: string; deck: JsonValue; folder: string }[];
let content: { dir: string; cleanup(): Promise<void> };

const readCollection = async (dir: 'accept' | 'reject'): Promise<{ name: string; text: string }[]> => {
	const names = (await readdir(join(DECKS, dir))).filter((n) => n.endsWith('.json')).sort();
	return Promise.all(names.map(async (n) => ({ name: n.slice(0, -'.json'.length), text: await readFile(join(DECKS, dir, n), 'utf8') })));
};

/** JSON 으로 읽히면 그 값, 아니면 null(그런 덱은 timeline 에 JSON 으로 건넬 수 없다) */
const parsed = (text: string): { deck: JsonValue } | null => {
	try {
		return { deck: JSON.parse(text) };
	} catch {
		return null;
	}
};

beforeAll(async () => {
	scenes = JSON.parse(await readFile(join(DECKS, 'scenes.json'), 'utf8'));
	accept = (await readCollection('accept')).map(({ name, text }) => ({ id: name, text }));
	content = await tempDir('ph-contract-decks-');
	// 덱마다 제 폴더에 둔다. 폴더 이름이 겹치면 나중 덱이 앞 덱의 파일을 덮어 앞 덱을 보지 못하므로 겹치지 않음을 단언한다
	const folders = new Set<string>();
	const put = async (folder: string, text: string): Promise<void> => {
		expect(folders.has(folder), `덱 폴더 이름이 겹친다: ${folder}`).toBe(false);
		folders.add(folder);
		await mkdir(join(content.dir, 'decks', folder), { recursive: true });
		await writeFile(join(content.dir, 'decks', folder, 'deck.json'), text);
	};
	for (const { id, text } of accept) await put(id, text);
	reject = [];
	for (const { name, text } of await readCollection('reject')) {
		const read = parsed(text);
		if (read === null) {
			expect(openDeckText({ id: name.replace('--', '-'), text }, scenes), name)
				.toMatchObject({ ok: false, errors: [{ rule: 'deck-shape', path: '' }] });
			continue;
		}
		// timeline에는 폴더 이름이 들어가지 않는다. 덱을 제 id의 폴더에 두어 파일 이름과의 비교를 뺀다.
		// id 가 덱 id 꼴이 아니면 <규칙>-<설명> 폴더에 둔다(그 덱은 꼴 검사에서 거절된다)
		const own = typeof read.deck === 'object' && read.deck !== null && !Array.isArray(read.deck) ? read.deck['id'] : undefined;
		const folder = typeof own === 'string' && DECK_ID.test(own) ? own : name.replace('--', '-');
		await put(folder, text);
		reject.push({ name, deck: read.deck, folder });
	}
});

afterAll(async () => {
	await content?.cleanup();
});

/** 화면에 그리는 덱에는 쓰는 버전만 있다 */
function projectDeck(edited: DeckJson) {
	const deck = withoutTakes(edited);
	const message = deckMessage(1, {
		id: '0123456789abcdef', player: '/g/0123456789abcdef/player.html', playerFiles: ['assets/_player-a.js'],
		scenes: {}, themes: {}, sceneMetas: scenes
	}, deck, 0);
	const read = readHubMessage(structuredClone(message), 'http://hub.test/g/fedcba9876543210/player.html');
	if (!('source' in read)) throw new Error('무대가 덱 메시지를 받지 못했다');
	expect(read.source).toMatchObject({ deck, sceneMetas: scenes });
	const input = readExpanderInput(read.source.deck, read.source.sceneMetas);
	if (!('deck' in input)) throw new Error(input.detail.text);
	const timeline = expandDeck(input.deck, input.scenes);
	if ('errors' in timeline) throw new Error(JSON.stringify(timeline.errors));
	expect(readPlan(timeline)).not.toHaveProperty('detail');
	return timeline;
}

const kinds = (field: FieldJson): string[] => (field.kind === 'list' ? ['list', ...kinds(field.item)] : [field.kind]);

describe('덱 계약', () => {
	it('decks/scenes.json 은 칸 일곱 종류, 두 분류, 이어 가기 장면, 판이 1 보다 큰 장면을 쓴다', () => {
		expect(scenes.scenes.map((s) => s.id)).toEqual(scenes.scenes.map((s) => s.id).sort());
		const used = new Set(scenes.scenes.flatMap((s) => Object.values(s.fields).flatMap(kinds)));
		expect([...used].sort()).toEqual(['boolean', 'color', 'list', 'media', 'number', 'select', 'text']);
		expect(new Set(scenes.scenes.map((s) => s.kind))).toEqual(new Set(['continuous', 'slide']));
		expect(scenes.scenes.some((s) => s.continuable)).toBe(true);
		expect(scenes.scenes.some((s) => s.version > 1)).toBe(true);
	});

	it('파일로 연 덱과 저장할 값에 같은 판·위치·경고를 적용한다', async () => {
		for (const { id, text } of accept) {
			const opened = await openDeckWithTakes({ contentRoot: content.dir, id, scenes });
			expect(openDeckText({ id, text }, scenes), id).toEqual(opened);
			const result = validateDeck(JSON.parse(text), { id, scenes });
			expect(result, id).toEqual(opened);
			if (!result.ok) throw new Error(id);
			expect(formatDeck(result.deck), id).toBe(text);
			const copied = duplicateDeck(result.deck, 'copy', scenes);
			const title = result.deck.title + ' 사본';
			expect(copied, id).toEqual({ ...result, deck: { ...result.deck, id: 'copy', title, derivedFrom: id } });
		}
		for (const { name, deck, folder } of reject) {
			const opened = await openDeckWithTakes({ contentRoot: content.dir, id: folder, scenes });
			// timeline 대조용 폴더는 id와 일치시켰다. 원래 시험의 서로 다른 폴더 이름도 따로 검사한다.
			expect(validateDeck(deck, { id: folder, scenes }), name).toEqual(opened);
			const original = name.replace('--', '-');
			const rejected = validateDeck(deck, { id: original, scenes });
			expect(rejected, name).toMatchObject({
				ok: false, errors: expect.arrayContaining([expect.objectContaining({ rule: name.split('--')[0] })])
			});
			if (name === 'deck-shape--id-differs-from-folder') {
				expect(rejected).toMatchObject({ errors: [{ path: '/id' }] });
			}
		}
	});

	it('제목만 바꿔 다시 열면 누락 장면·모르는 전환·짝 없는 이어 가기까지 보존하고 역연산이 원문을 복원한다', async () => {
		for (const { id, text } of accept) {
			const opened = await openDeckWithTakes({ contentRoot: content.dir, id, scenes });
			if (!opened.ok) throw new Error(id);
			const changed = applyEdit(opened.deck, { kind: 'setDeck', title: '제목 변경' }, scenes);
			if (!changed.ok) throw new Error(JSON.stringify(changed.errors));
			const reopened = openDeckText({ id, text: formatDeck(changed.deck) }, scenes);
			expect(reopened, id).toEqual({ ...opened, deck: { ...opened.deck, title: '제목 변경' } });
			if (!reopened.ok) throw new Error(id);
			const plan = projectDeck(reopened.deck);
			if (id === 'continue-without-source') {
				expect(plan.segments[1]).toMatchObject({ continueFrom: null, warnings: [expect.stringContaining('solo')] });
			}
			const original = applyEdit(reopened.deck, changed.inverse, scenes);
			if (!original.ok) throw new Error(JSON.stringify(original.errors));
			expect(formatDeck(original.deck), id).toBe(text);
		}
	});

	it('거절할 덱마다 뜻한 자리 하나를 짚는다', async () => {
		const found = (await readCollection('reject')).map(({ name, text }) => {
			const read = openDeckText({ id: name.replace('--', '-'), text }, scenes);
			return [name, read.ok ? null : read.errors.map(({ path }) => path)];
		});
		expect(Object.fromEntries(found)).toEqual(REJECT_PATHS);
	});

	it('덧씌운 값이 내용에 없는 칸을 가리키거나 이어진 구간끼리 다르면 경고만 한다', async () => {
		const opened = await openDeck({ contentRoot: content.dir, id: 'overlay-warnings', scenes });
		if (!opened.ok) throw new Error(JSON.stringify(opened.errors));
		expect(opened.warnings.map((warning) => `${warning.rule} ${warning.path}`).sort()).toEqual([
			'adjust-field-missing /segments/2/adjust/1/at',
			'adjust-field-missing /segments/2/adjust/2/at',
			'part-adjust-differs /segments/1/adjust',
			'part-canvas-differs /segments/1/canvas'
		]);
		for (const id of ['overlay-values', 'overlay-deck-canvas']) {
			expect(await openDeck({ contentRoot: content.dir, id, scenes }), id).toMatchObject({ warnings: [] });
		}
	});

	it('다른 것을 고치거나 복제하고 붙여넣어도 덧씌운 값이 남고, 되돌리면 원문이 된다', async () => {
		const opened = await openDeck({ contentRoot: content.dir, id: 'overlay-values', scenes });
		if (!opened.ok) throw new Error(JSON.stringify(opened.errors));
		const { deck } = opened;
		const [kept] = deck.segments;
		if (!kept?.canvas || !kept.adjust || !deck.type) throw new Error('덧씌운 값이 없다');
		const clip = { deckId: deck.id, segments: [kept] };
		const edits: EditJson[] = [
			{ kind: 'setProps', id: 'kept', props: { ...kept.props, title: '계절별 강수량' } },
			{ kind: 'setNotes', id: 'kept', notes: '새 노트' },
			{ kind: 'setDeck', theme: 'night-field' },
			{ kind: 'move', ids: ['kept'], index: 2 },
			{ kind: 'duplicate', clip, index: 1, ids: ['copied'], parts: [] },
			{ kind: 'duplicate', clip: { ...clip, deckId: 'other-deck' }, index: 3, ids: ['pasted'], parts: [] }
		];
		for (const edit of edits) {
			const changed = applyEdit(deck, edit, scenes);
			if (!changed.ok) throw new Error(JSON.stringify(changed.errors));
			const reopened = openDeckText({ id: deck.id, text: formatDeck(changed.deck) }, scenes);
			if (!reopened.ok) throw new Error(JSON.stringify(reopened.errors));
			expect(reopened.deck.type, edit.kind).toEqual(deck.type);
			for (const id of 'ids' in edit ? ['kept', ...edit.ids] : ['kept']) {
				expect(reopened.deck.segments.find((segment) => segment.id === id), `${edit.kind} ${id}`)
					.toMatchObject({ canvas: kept.canvas, adjust: kept.adjust });
			}
			const restored = applyEdit(changed.deck, changed.inverse, scenes);
			if (!restored.ok) throw new Error(JSON.stringify(restored.errors));
			expect(formatDeck(restored.deck), edit.kind).toBe(formatDeck(deck));
		}
	});

	it('이어 갈 원본을 뒤로 옮기면 경고가 붙고 되돌리면 정지 자리와 짝을 되찾는다', async () => {
		const opened = await openDeck({ contentRoot: content.dir, id: 'nine-stops', scenes });
		if (!opened.ok) throw new Error(JSON.stringify(opened.errors));
		const moved = applyEdit(opened.deck, { kind: 'move', ids: ['river-a'], index: 3 }, scenes);
		if (!moved.ok) throw new Error(JSON.stringify(moved.errors));
		expect(moved.deck.segments[2]).toMatchObject({ id: 'river-b', enter: { kind: 'continue' } });
		expect(projectDeck(moved.deck).segments[2]).toMatchObject({ continueFrom: null, warnings: [expect.stringContaining('river')] });
		const restored = applyEdit(moved.deck, moved.inverse, scenes);
		if (!restored.ok) throw new Error(JSON.stringify(restored.errors));
		const plan = projectDeck(restored.deck);
		expect(plan.segments[3]).toMatchObject({ continueFrom: 0, warnings: [] });
		expect(plan).toStrictEqual(projectDeck(opened.deck));
	});

	it('accept/ 의 모든 덱을 deck-catalog 와 timeline 이 받는다', async () => {
		expect(accept.map((d) => d.id)).toEqual(
			expect.arrayContaining([
				'nine-stops',
				'no-segments',
				'tall-canvas',
				'three-parts',
				'many-sources',
				'continue-without-source',
				'unknown-transition',
				'unknown-scene',
				'variant-theme',
				'page-frame',
				'page-frame-off',
				'overlay-values',
				'overlay-deck-canvas',
				'overlay-warnings',
				'takes',
				'takes-pinned-scene',
				'take-left-alone'
			])
		);
		for (const { id } of accept) {
			// 편집 화면은 버전이 든 덱을, 나머지는 뗀 덱을 편다. 정지 자리는 쓰는 모습에만 있다
			for (const open of [openDeck, openDeckWithTakes]) {
				const opened = await open({ contentRoot: content.dir, id, scenes });
				expect(opened, `deck-catalog: ${id}`).toMatchObject({ ok: true });
				if (!opened.ok) continue;
				const sent: JsonValue = JSON.parse(JSON.stringify(opened.deck));
				const timeline = expandDeck(sent, scenes);
				expect(timeline, `timeline: ${id} ${JSON.stringify('errors' in timeline ? timeline.errors : null)}`).not.toHaveProperty('errors');
				// 구간마다 1 + beats.length 개의 정지 자리
				const stops = opened.deck.segments.reduce((sum, segment) => sum + 1 + segment.beats.length, 0);
				expect('stops' in timeline ? timeline.stops.length : null, `timeline: ${id}`).toBe(stops);
			}
		}
	});

	it('여는 함수의 기본은 버전을 뗀 덱이다. 쓰는 모습은 그대로고 쓰지 않는 버전의 경고는 남기지 않는다', async () => {
		for (const { id } of accept) {
			const whole = await openDeckWithTakes({ contentRoot: content.dir, id, scenes });
			if (!whole.ok) throw new Error(id);
			expect(await openDeck({ contentRoot: content.dir, id, scenes }), id).toEqual({
				ok: true, warnings: whole.warnings.filter(({ path }) => !path.includes('/takes/')), deck: withoutTakes(whole.deck)
			});
		}
		const pinned = await openDeck({ contentRoot: content.dir, id: 'takes-pinned-scene', scenes });
		expect(pinned).toMatchObject({ ok: true, warnings: [{ rule: 'unknown-scene', path: '/segments/0/scene' }] });
		expect(JSON.stringify(pinned)).not.toContain('takes/');
	});

	it('쓰지 않는 버전도 그 버전의 자리로 검사하고, 남길 때의 장면이 없으면 덱을 막지 않고 경고한다', async () => {
		const places = async (id: string, list: SceneMetaListJson) => {
			const opened = await openDeckWithTakes({ contentRoot: content.dir, id, scenes: list });
			return opened.ok ? opened.warnings.map(({ rule, path }) => `${rule} ${path}`) : opened.errors.map(({ rule, path }) => `error ${rule} ${path}`);
		};
		expect(await places('takes', scenes)).toEqual([]);
		expect(await places('takes-pinned-scene', scenes)).toEqual([
			'unknown-scene /segments/0/scene',
			'unknown-scene /segments/0/takes/1/scene',
			'take-fields-differ /segments/0/takes/2/props',
			'unknown-scene /segments/0/takes/3/scene'
		]);
		// 남길 때의 장면이 세대에 있으면 그 장면의 칸으로 본다
		const quote = scenes.scenes.find(({ id }) => id === 'quote-card');
		if (!quote) throw new Error('quote-card 가 없다');
		const then = { ...quote, id: 'quote-card@' + '2'.repeat(39) + 'b', fields: { words: quote.fields.quote } };
		expect(await places('takes-pinned-scene', { scenes: [...scenes.scenes, then] })).toEqual([
			'unknown-scene /segments/0/scene',
			'unknown-scene /segments/0/takes/3/scene'
		]);
	});

	it('쓰지 않는 버전 때문에 열지 못하면 뗀 쪽은 자리만 알린다', async () => {
		const id = 'prop-field-in-take';
		expect(await openDeckWithTakes({ contentRoot: content.dir, id, scenes })).toMatchObject({
			ok: false, errors: [{ path: '/segments/0/takes/0/props/align', message: expect.stringContaining('가운데 하나여야 한다') }]
		});
		expect(await openDeck({ contentRoot: content.dir, id, scenes })).toEqual({
			ok: false, errors: [{ rule: 'prop-field', path: '/segments/0/takes/0', message: expect.stringMatching(/^쓰지 않는 버전에 잘못이 있어/) }]
		});
	});

	it('timeline 은 nine-stops 를 정지 자리 아홉으로 펴고, 4와 7(번호 3과 6)의 기준 시각과 진행도가 같다', () => {
		const deck = accept.find((d) => d.id === 'nine-stops');
		const timeline = expandDeck(JSON.parse(deck?.text ?? 'null'), scenes);
		if ('errors' in timeline) throw new Error(JSON.stringify(timeline.errors));
		expect(timeline.stops).toHaveLength(9);
		expect([timeline.stops[6]?.at, timeline.stops[6]?.progress]).toEqual([timeline.stops[3]?.at, timeline.stops[3]?.progress]);
		expect(timeline.segments[3]?.continueFrom).toBe(0);
	});

	it('timeline 은 page-frame 의 정지 자리마다 구간 차례의 쪽 번호와 출처 줄을 싣고, 쪽 틀을 끈 구간과 끈 덱에는 싣지 않는다', async () => {
		const framesOf = async (id: string): Promise<unknown[]> => {
			// deck-catalog 가 연 덱을 그대로 넘긴다(허브가 플레이어에 싣는 값과 같다)
			const opened = await openDeck({ contentRoot: content.dir, id, scenes });
			if (!opened.ok) throw new Error(JSON.stringify(opened.errors));
			const sent: JsonValue = JSON.parse(JSON.stringify(opened.deck));
			const timeline = expandDeck(sent, scenes);
			if ('errors' in timeline) throw new Error(JSON.stringify(timeline.errors));
			return timeline.stops.map((stop) => stop.pageFrame);
		};
		const source = '기상청 기후통계, 2024';
		expect(await framesOf('page-frame')).toEqual([
			// 쪽 틀을 끈 첫 구간도 번호 1을 차지한다
			null,
			{ page: 2, source },
			{ page: 2, source },
			{ page: 2, source },
			{ page: 3, source: null }
		]);
		expect(await framesOf('page-frame-off')).toEqual([null, null]);
	});

	it('timeline 은 reject/ 의 덱마다 판·꼴·멈춤점 규칙에서 deck-catalog 와 같은 규칙과 자리로 거절한다', async () => {
		const covered = new Set<string>();
		for (const { name, deck, folder } of reject) {
			const opened = await openDeckWithTakes({ contentRoot: content.dir, id: folder, scenes });
			const want = opened.ok ? [] : opened.errors.filter((e) => TIMELINE_RULES.has(e.rule)).map(issueKey).sort();
			const timeline = expandDeck(deck, scenes);
			const got = 'errors' in timeline ? timeline.errors.map(issueKey).sort() : [];
			expect(got, name).toEqual(want);
			for (const issue of 'errors' in timeline ? timeline.errors : []) covered.add(issue.rule);
		}
		// 모음이 timeline 이 맡는 규칙을 모두 쓴다
		expect([...covered].sort()).toEqual([...TIMELINE_RULES].sort());
	});
});
