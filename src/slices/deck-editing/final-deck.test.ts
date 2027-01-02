/** 최종본에 넣는 덱이 그때의 장면 코드를 가리키는지, 새 덱이 그 모습을 잃지 않는지 본다. 장면 코드의 답은 시험이 정한다. */
import { describe, expect, it, vi } from 'vitest';
import { readDeckShape } from './deck.wire.ts';
import { keptDeck, reopenedDeck } from './final-deck.client.ts';
import { blockedDeck } from './final-problems.client.ts';
import { formatDeck, type DeckJson, type SegmentJson } from './format.wire.ts';
import type { SceneCodes } from './former-looks.client.ts';
import type { SceneMetaListJson } from './ports.ts';

const HEAD = 'a'.repeat(40);
const SCENES = 'b'.repeat(40);
const OLD = 'c'.repeat(40);
const LATER = 'd'.repeat(40);

const row = (id: string, scene: string, more: Partial<SegmentJson> = {}): SegmentJson =>
	({ id, scene, sceneVersion: 1, seed: 1, props: { title: id }, beats: [], ...more });
const deck = (segments: SegmentJson[], more: Partial<DeckJson> = {}): DeckJson =>
	({ v: 1, id: 'talk', title: '발표', canvas: { w: 1280, h: 720 }, theme: 'default', segments, ...more });
const read = (text: string, id: string): DeckJson => {
	const found = readDeckShape(text, { id });
	if (!found.ok) throw new Error(JSON.stringify(found.errors));
	expect(text).toBe(formatDeck(found.deck));
	return found.deck;
};
const scene = (id: string, fields: SceneMetaListJson['scenes'][number]['fields'] = {
	title: { kind: 'text', label: '제목', description: null }
}): SceneMetaListJson['scenes'][number] =>
	({ id, version: 1, name: id, kind: 'slide', fields, anchors: [], beats: null, beatDur: 300, continuable: false, variantOf: null });
const metas: SceneMetaListJson = { scenes: [scene('title'), scene('chart'), scene('map')] };

/** 코드가 달라진 장면의 이름만 적는다 */
const codes = (commit: string | null = LATER, ...edited: string[]) => ({
	commitOf: vi.fn<SceneCodes['commitOf']>(async () => commit),
	same: vi.fn<SceneCodes['same']>(async (pairs) => pairs.map(({ scene }) => !edited.includes(scene)))
});

describe('최종본에 넣는 덱', () => {
	it('내용 리포의 장면만 그때의 커밋에 묶고, 이미 묶인 장면과 허브의 장면은 그대로 둔다', async () => {
		const answers = codes(SCENES);
		const before = deck([row('one', 'chart', { notes: '노트' }), row('two', 'title'), row('three', 'map@' + OLD)], { derivedFrom: 'base' });
		const kept = await keptDeck({ id: 'talk', text: formatDeck(before), head: HEAD, scenes: ['chart', 'map'] }, answers);
		if (!kept.ok) throw new Error(kept.message);
		expect(kept.title).toBe('발표');
		expect(read(kept.text, 'talk')).toEqual(
			{ ...before, segments: [row('one', 'chart@' + SCENES, { notes: '노트' }), row('two', 'title'), row('three', 'map@' + OLD)] }
		);
		expect(answers.commitOf.mock.calls).toEqual([[HEAD]]);
	});

	it('쓰지 않는 버전은 글과 이름표까지 떼어 낸다', async () => {
		const segment = row('one', 'chart', {
			takes: [
				{ id: 'v1', name: '숨길 이름', why: '숨길 까닭', scene: 'map', sceneVersion: 1, seed: 1, props: { title: '숨길 글' }, beats: [], notes: '숨길 노트' },
				{ id: 'v2', name: '쓰는 이름', use: true }
			]
		});
		const kept = await keptDeck({ id: 'talk', text: formatDeck(deck([segment])), head: HEAD, scenes: ['chart'] }, codes(SCENES));
		if (!kept.ok) throw new Error(kept.message);
		expect(kept.text).not.toMatch(/숨길|쓰는 이름|takes/);
		expect(read(kept.text, 'talk').segments).toEqual([row('one', 'chart@' + SCENES)]);
	});

	it('묶을 장면이 없으면 커밋을 묻지 않고, 커밋을 덱에 적을 수 없으면 까닭을 알린다', async () => {
		const quiet = codes();
		const text = formatDeck(deck([row('one', 'title'), row('two', 'chart@' + OLD)]));
		expect(await keptDeck({ id: 'talk', text, head: HEAD, scenes: ['chart'] }, quiet)).toEqual({ ok: true, title: '발표', text });
		expect(quiet.commitOf).not.toHaveBeenCalled();
		const loose = { id: 'talk', text: formatDeck(deck([row('one', 'chart')])), head: HEAD, scenes: ['chart'] };
		expect(await keptDeck(loose, codes(null))).toEqual({ ok: false, message: expect.stringContaining('커밋') });
		expect(await keptDeck({ ...loose, id: 'other' }, codes())).toEqual({ ok: false, message: expect.stringContaining('읽을 수 없습니다') });
	});
});

describe('최종본으로 만든 덱', () => {
	const final = deck([row('one', 'chart@' + SCENES), row('two', 'title'), row('three', 'map@' + OLD), row('four', 'chart@' + SCENES)]);
	const input = { text: formatDeck(final), source: 'talk', id: 'again', title: '다시 하는 발표', head: HEAD };

	it('코드가 그대로인 장면만 이름으로 되돌리고, 달라진 장면은 묶은 채 둔다', async () => {
		const answers = codes(LATER, 'map');
		const made = await reopenedDeck(input, answers, metas);
		if (!made.ok) throw new Error(JSON.stringify(made.issues));
		expect(read(made.text, 'again')).toEqual({
			...final, id: 'again', title: '다시 하는 발표', derivedFrom: 'talk',
			segments: [row('one', 'chart'), row('two', 'title'), row('three', 'map@' + OLD), row('four', 'chart')]
		});
		// 같은 장면을 구간마다 묻지 않고, 지금 라이브의 장면 커밋과 견준다
		expect(answers.commitOf.mock.calls).toEqual([[HEAD]]);
		expect(answers.same.mock.calls).toEqual([[[{ scene: 'chart', a: SCENES, b: LATER }, { scene: 'map', a: OLD, b: LATER }]]]);
	});

	it('묶은 장면이 없으면 장면 코드를 묻지 않고, 커밋 이름을 얻지 못하면 지금 커밋과 견준다', async () => {
		const quiet = codes();
		const plain = formatDeck(deck([row('one', 'title')]));
		expect((await reopenedDeck({ ...input, text: plain }, quiet, metas)).ok).toBe(true);
		expect(quiet.commitOf).not.toHaveBeenCalled();
		expect(quiet.same).not.toHaveBeenCalled();
		const nameless = codes(null);
		await reopenedDeck(input, nameless, metas);
		expect(nameless.same.mock.calls[0]?.[0][0]).toEqual({ scene: 'chart', a: SCENES, b: HEAD });
	});

	it('지금 장면의 칸과 맞지 않는 구간을 빼지 않고 그 자리를 알린다', async () => {
		const narrowed = { scenes: [scene('title', { heading: { kind: 'text', label: '제목', description: null } }), scene('chart'), scene('map')] };
		const made = await reopenedDeck(input, codes(), narrowed);
		if (made.ok) throw new Error('칸이 맞지 않는 덱을 만들었다');
		expect(made.issues.map(({ rule, path }) => rule + ' ' + path)).toEqual(['prop-field /segments/1/props/heading', 'prop-field /segments/1/props/title']);
		expect(made.message).toBe('최종본으로 덱을 만들지 못했습니다. 2번 슬라이드의 「제목」 칸: 지금 컴포넌트에 필요한 값이 없습니다. 2번 슬라이드의 「title」 칸: 지금 컴포넌트에 없는 칸입니다.');
	});

	it('목록과 갈래 안의 칸도 장면이 정한 이름으로 적고, 넷째부터는 몇 곳인지만 적는다', async () => {
		const label = (name: string) => ({ kind: 'text', label: name, description: null }) as const;
		const rows = { scenes: [scene('title', { rows: { kind: 'list', description: null, item: {
			kind: 'variant', label: '줄', description: null, tag: 'kind', cases: { done: { name: label('이름'), when: label('때') } }
		} } })] };
		const text = formatDeck(deck([
			row('one', 'title', { props: { rows: [{ kind: 'done', name: '첫째', when: '봄' }, { kind: 'done', name: 3 }] } }),
			row('two', 'title', { props: { rows: '없음', more: 1, 'a/b': 1 } })
		]));
		const made = await reopenedDeck({ ...input, text }, codes(), rows);
		if (made.ok) throw new Error('칸이 맞지 않는 덱을 만들었다');
		expect(made.issues).toHaveLength(5);
		expect(made.message).toBe('최종본으로 덱을 만들지 못했습니다. 1번 슬라이드의 「줄」 2번째 「이름」 칸: 값이 지금 컴포넌트와 맞지 않습니다. ' +
			'1번 슬라이드의 「줄」 2번째 「때」 칸: 지금 컴포넌트에 필요한 값이 없습니다. 2번 슬라이드의 「줄」 칸: 값이 지금 컴포넌트와 맞지 않습니다. 그 밖에 2곳이 더 있습니다.');
	});

	it('묶은 장면의 칸이 그 뒤에 바뀌었어도 그때의 모습으로 만든다', async () => {
		const changed = { scenes: [scene('title'), scene('chart'), scene('map', {})] };
		const made = await reopenedDeck(input, codes(LATER, 'map'), changed);
		if (!made.ok) throw new Error(JSON.stringify(made.issues));
		expect(read(made.text, 'again').segments[2]).toEqual(row('three', 'map@' + OLD));
	});

	it('지운 덱을 같은 id 로 다시 만들면 원본의 원본을 지키고, 제목과 최종본의 꼴을 확인한다', async () => {
		const derived = { ...input, text: formatDeck({ ...final, derivedFrom: 'base' }), id: 'talk' };
		const made = await reopenedDeck(derived, codes(), metas);
		if (!made.ok) throw new Error(JSON.stringify(made.issues));
		expect(read(made.text, 'talk')).toMatchObject({ id: 'talk', derivedFrom: 'base' });
		expect(await reopenedDeck({ ...input, source: 'other' }, codes(), metas)).toMatchObject({ ok: false, issues: [{ path: '/id' }] });
	});
});

describe('저장 검사가 막은 덱', () => {
	const [gone, kept] = ['1'.repeat(64), '2'.repeat(64)];
	const shown = row('two', 'chart', { props: { image: 'media:' + gone, rows: [{ image: 'media:' + kept }, { image: 'media:' + gone }] } });
	const text = formatDeck(deck([row('one', 'title'), shown], { theme: 'plain' }));
	const chart = { scenes: [scene('title'), scene('chart', { image: { kind: 'media', label: '그림', description: null, pixels: false } })] };

	it('없는 테마와, 기록이나 파일이 없는 매체를 부르는 칸만 적는다', () => {
		const missing = '최종본으로 덱을 만들지 못했습니다. ';
		const theme = '테마 「plain」: 없거나 테마 검사에 걸려 쓸 수 없습니다.';
		const places = '2번 슬라이드의 「그림」 칸: 그림·영상의 등록 기록이나 파일이 없습니다. 2번 슬라이드의 「rows」 2번째 「image」 칸: 그림·영상의 등록 기록이나 파일이 없습니다.';
		expect(blockedDeck({ text, id: 'talk', media: [gone], themes: ['default'] }, chart)).toBe(missing + theme + ' ' + places);
		expect(blockedDeck({ text, id: 'talk', media: [gone], themes: ['plain'] }, chart)).toBe(missing + places);
		expect(blockedDeck({ text, id: 'talk', media: [], themes: ['default'] }, chart)).toBe(missing + theme);
	});

	it('다른 까닭으로 막혔거나 테마의 목록을 모르면 지어내지 않는다', () => {
		expect(blockedDeck({ text, id: 'talk', media: [], themes: ['plain'] }, chart)).toBeNull();
		expect(blockedDeck({ text, id: 'talk', media: [], themes: null }, chart)).toBeNull();
		expect(blockedDeck({ text, id: 'other', media: [gone], themes: [] }, chart)).toBeNull();
	});
});

it('첫 장이 빠진 최종본의 표지와 복원한 덱이 같고 전체 제외는 거절한다', async () => {
	const first = row('hide', 'chart', { skip: true, notes: '빠질 노트', props: { title: '빠질 그림' } });
	const last = row('cover', 'title');
	const keep = (...rows: SegmentJson[]) => keptDeck({ id: 'talk', text: formatDeck(deck(rows)), head: HEAD, scenes: [] }, codes());
	const saved = await keep(first, last);
	if (!saved.ok) throw new Error(saved.message);
	expect(read(saved.text, 'talk').segments).toEqual([last]);
	const restored = await reopenedDeck({ text: saved.text, source: 'talk', id: 'back', title: '복원', head: HEAD }, codes(), metas);
	if (!restored.ok) throw new Error(restored.message);
	expect(read(restored.text, 'back').segments).toEqual([last]);
	expect(await keep(first)).toMatchObject({ ok: false, message: expect.stringContaining('모든 슬라이드') });

	// 발표 구성은 남기되, 싣지 않은 장과 그래서 빈 구성은 뺀다
	const runs = [{ id: 'brief', name: '요약', segments: ['hide', 'cover'] }, { id: 'gone', name: '빈 구성', segments: ['hide'] }];
	const arranged = await keptDeck({ id: 'talk', text: formatDeck({ ...deck([first, last]), runs }), head: HEAD, scenes: [] }, codes());
	if (!arranged.ok) throw new Error(arranged.message);
	expect(read(arranged.text, 'talk').runs).toEqual([{ id: 'brief', name: '요약', segments: ['cover'] }]);
});
