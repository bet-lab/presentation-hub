import { expect, it } from 'vitest';
import type { DeckJson } from './format.wire.ts';
import { runCount, runOutput } from './output.client.ts';
import { selectRun, withRun } from './run.server.ts';

const deck: DeckJson = {
	v: 1, id: 'talk', title: '질문 <답변>', theme: 'default', canvas: { w: 1280, h: 720 },
	segments: ['a', 'b', 'c'].map(id => ({ id, scene: 'title', sceneVersion: 1, seed: 1, props: { title: id }, beats: [] })),
	runs: [{ id: 'short', name: '요약', segments: ['c', 'a'] }]
};
const source = (value: DeckJson) => ({ opened: { ok: true as const, deck: value, warnings: [] } });
const page = '/decks/talk';
const scope = { contentRoot: 'live', page };
const run = 'short';

it('목록에서는 고르게 하고 전체 슬라이드를 고른 주소에서는 다시 묻지 않는다', async () => {
	const form = await selectRun(source(deck), runOutput, scope, true).choice?.text();
	expect(form).toContain('질문 &lt;답변&gt;');
	expect(form).toContain('요약');
	expect(form).not.toContain('0장');
	expect(runCount(deck, '')).toBe('발표 3장');
	expect(runCount({ ...deck, segments: [{ ...deck.segments[0], skip: true }, deck.segments[1]] }, '')).toBe('발표 1장 · 1장 제외');
	expect(withRun('/present?source=saved', { run: '' })).toBe('/present?source=saved&run=');
	expect(selectRun(source(deck), runOutput, { ...scope, address: { run: '' } }, true).choice).toBeUndefined();
	expect(selectRun(source({ ...deck, runs: [] }), runOutput, scope, true).choice).toBeUndefined();
});

it('이미 연 순서는 사본이나 다른 덱과 섞지 않는다. 구성이 지워져도 이미 시작한 순서는 남는다', async () => {
	const before = selectRun(source(deck), runOutput, { ...scope, address: { run } });
	expect(before.address.order).toBeTruthy();
	const copy = { ...deck, title: '미저장' };
	expect(selectRun(source(copy), runOutput, { ...scope, address: { run }, text: 'copy' }).source.opened).toMatchObject({ deck: { title: '미저장' } });
	const after = source({ ...deck, runs: [{ id: run, name: '요약', segments: ['a', 'b'] }] });
	expect(selectRun(after, runOutput, { ...scope, address: before.address }).source).toEqual(before.source);
	expect(selectRun(after, runOutput, { ...scope, address: { run } }).source.opened).toMatchObject({ deck: { segments: [{ id: 'a' }, { id: 'b' }] } });
	const gone = source({ ...deck, runs: [] });
	const resumed = selectRun(gone, runOutput, { ...scope, page: '/decks/changed', address: before.address });
	expect(resumed.source).toEqual(before.source);
	const initial = selectRun(gone, runOutput, { ...scope, address: { run } });
	expect(await initial.choice?.text()).toContain(runOutput.missing);
});

it('지워지거나 제외된 장뿐인 구성에서는 시작을 막고 편집기 주소를 알린다', async () => {
	const value: DeckJson = { ...deck, segments: [deck.segments[1], { ...deck.segments[2], skip: true }] };
	const answer = selectRun(source(value), runOutput, { ...scope, address: { run } });
	expect(answer.source.opened.ok).toBe(false);
	const form = await answer.choice?.text();
	expect(form).toContain('발표 0장 · 1장 제외 · 1장 삭제');
	expect(form).toContain('value="short" disabled');
	expect(form).toContain('/decks/talk/edit');
});

it('첫 순서를 주소에 남겨 원본 추가·수정·제외와 구성 삭제 뒤에도 최신 본문과 판을 쓴다', async () => {
	const { address } = selectRun(source(deck), runOutput, { ...scope, address: { run } });
	const fresh: DeckJson = { ...deck, segments: [{ ...deck.segments[0], id: 'new' }, ...deck.segments,
	].map(row => row.id === 'a' ? { ...row, skip: true, props: { title: '새 제목' } } : row) };
	delete fresh.runs;
	const opened = selectRun({ ...source(fresh), tag: 'latest' }, runOutput, { ...scope, address }, true);
	expect(opened.source).toMatchObject({ tag: 'latest', opened: { ok: true, sourceStops: [2, 0], sourceIndices: [3, 1],
		deck: { segments: [{ id: 'c' }, { id: 'a', props: { title: '새 제목' } }] } } });
});

it('다른 발표 33개를 더 열어도 처음의 원본 순서를 다시 읽는다', () => {
	const { address } = selectRun(source(deck), runOutput, { ...scope, address: { run } });
	const segments = Array.from({ length: 33 }, (_, i) => ({ ...deck.segments[0], id: 'next-' + i }));
	const runs = segments.map(({ id }) => ({ id, name: id, segments: [id] }));
	const changed = source({ ...deck, segments: [...segments, ...deck.segments], runs });
	for (const { id } of runs) expect(selectRun(changed, runOutput, { ...scope, address: { run: id } }).source.opened.ok).toBe(true);
	expect(selectRun(changed, runOutput, { ...scope, address }).source.opened).toMatchObject({
		sourceIndices: [35, 33], deck: { segments: [{ id: 'c' }, { id: 'a' }] }
	});
});

it('중복·잘못된 형식·긴 주소와 모든 장을 잃은 발표에서는 구성 이름을 내보내지 않는다', async () => {
	for (const order of ['', 'x', '[["a",0],["a",1]]', '[["a",1],["b",1]]', '[["a",0,0.4,0.1]]', '[["a",-1]]', 'a'.repeat(10001), '[["gone",0]]']) {
		const scopeWithOrder = { ...scope, address: { run, order } };
		const stage = selectRun(source(deck), runOutput, scopeWithOrder, true);
		expect(stage.source.opened.ok).toBe(false);
		const text = await stage.choice?.text();
		expect(text).not.toContain('요약');
		expect(text).not.toContain('/edit');
		expect(await selectRun(source(deck), runOutput, scopeWithOrder).choice?.text()).toContain('/edit');
	}
});

it('이전 발표에서 지운 장은 건너뛰고 원본 멈춤점 번호를 유지한다', () => {
	const address = { run, order: '[["a",3,0.3,0.7],["gone",0],["c",2]]' };
	const changed = { ...deck, segments: [{ ...deck.segments[0], beats: [{ at: 0.7 }] }, deck.segments[2]] };
	expect(selectRun(source(changed), runOutput, { ...scope, address }).source.opened).toMatchObject({ sourceStops: [3, 5, 2] });
});
