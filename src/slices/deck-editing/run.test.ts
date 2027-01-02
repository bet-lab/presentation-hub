import { readOrder, writeOrder } from './run-order.wire.ts';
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
	const gone = writeOrder([{ id: 'gone', start: 0, end: 1, beats: [] }]).text;
	for (const order of ['', 'x', 'sYQ.0*sYQ.1', 'sYQ.1*sYg.1', 'sYQ.0.1_0.4_0.1', 'sYQ.-1', 'sYQ.1.r7', 'a'.repeat(10001), gone]) {
		const scopeWithOrder = { ...scope, address: { run, order } };
		const stage = selectRun(source(deck), runOutput, scopeWithOrder, true);
		expect(stage.source.opened.ok).toBe(false);
		expect(stage.choice?.status).toBe(order === gone ? 410 : 400);
		const text = await stage.choice?.text();
		expect(text).not.toContain('요약');
		expect(text).not.toContain('/edit');
		expect(await selectRun(source(deck), runOutput, scopeWithOrder).choice?.text()).toContain('/edit');
	}
});

it('이전 발표에서 지운 장은 건너뛰고 원본 멈춤점 번호를 유지한다', () => {
	const address = { run, order: writeOrder([
		{ id: 'a', start: 3, end: 1, beats: [0.3, 0.7] }, { id: 'gone', start: 0, end: 1, beats: [] }, { id: 'c', start: 2, end: 1, beats: [] }
	]).text };
	const changed = { ...deck, segments: [{ ...deck.segments[0], beats: [{ at: 0.7 }] }, deck.segments[2]] };
	expect(selectRun(source(changed), runOutput, { ...scope, address }).source.opened).toMatchObject({ sourceStops: [3, 5, 2] });
});

const board = { ...deck.segments[1], beats: [{ at: 0.2 }, { at: 0.5 }, { at: 0.8 }] };
const last = { ...board, id: 'd', beats: [] };
const four = { ...deck, segments: [deck.segments[0], board, deck.segments[2], last],
	runs: [{ id: run, name: '요약', segments: ['d', 'b', 'a', 'c'] }] };

function resume(segments: DeckJson['segments']) {
	const { address } = selectRun(source(four), runOutput, { ...scope, address: { run } });
	return selectRun(source({ ...four, segments }), runOutput, { ...scope, address }).source.opened;
}

it('옮기거나 지운 멈춤점은 그 장의 앞 멈춤점이나 첫 자리에 잇는다', () => {
	for (const beats of [[{ at: 0.2 }, { at: 0.6 }], [{ at: 0.2 }], []]) {
		expect(resume([last, { ...board, beats }])).toMatchObject({ fallbackStops: expect.arrayContaining([[3, beats.length ? 2 : 1]]) });
	}
});

it('사라진 장은 구성의 다음 장, 끝이면 앞 장의 처음으로 잇는다', () => {
	expect(resume([last, deck.segments[0]])).toMatchObject({ fallbackStops: expect.arrayContaining([[3, 1], [5, 1]]) });
});

it('발표 도중 나눈 뒷조각의 멈춤점을 찾고 원래 범위 밖이나 새로 넣은 장은 빼 둔다', () => {
	const head: DeckJson['segments'][number] = { ...board, part: 'p', range: [0, 0.2], beats: board.beats.slice(0, 1) };
	const tail: DeckJson['segments'][number] = { ...head, id: 'tail', range: [0.2, 1], beats: board.beats.slice(1), skip: true as const };
	expect(resume([head, tail, { ...last, id: 'new' }, last])).toMatchObject({
		deck: { segments: [{ id: 'd' }, { id: 'b' }, { id: 'tail' }] }, sourceStops: [6, 1, 2, 7, 3, 4]
	});
});

it('UUID와 같은 멈춤점 네 개를 쓰는 300장도 순서와 원본 id가 주소에서 돌아온다', () => {
	const segments = Array.from({ length: 300 }, (_, i) => ({ ...board, id: 'f47ac10b-58cc-4372-a567-' + String(i).padStart(12, '0'),
		beats: [0.2, 0.4, 0.6, 0.8].map(at => ({ at })) }));
	const value = source({ ...four, segments, runs: [{ id: run, name: '상세', segments: segments.map(row => row.id) }] });
	const { address } = selectRun(value, runOutput, { ...scope, address: { run } });
	expect(address.order).toBeTruthy();
	expect(selectRun(value, runOutput, { ...scope, address }).source.opened).toMatchObject({ deck: { segments } });
});

it('긴 구성은 실제로 주소에 들어가는 앞 장 수를 구한다. 한글과 기호도 원본 id를 유지한다', () => {
	const items = Array.from({ length: 600 }, (_, start) => ({ id: '한글 *./+ 🎞 ' + start, start, end: 1, beats: [] }));
	const { text, count } = writeOrder(items);
	expect(count).toBeGreaterThan(100);
	expect(count).toBeLessThan(items.length);
	expect(readOrder(text)).toEqual(items.slice(0, count));
	expect(new URLSearchParams({ order: text }).get('order')).toBe(text);
	expect(writeOrder(items.slice(0, count + 1)).count).toBe(count);
});

it('원래 구성에서 빠진 다음 조각과 새 장은 같은 part라도 나눈 범위 밖이면 들어오지 않는다', () => {
	const first: DeckJson['segments'][number] = { ...board, part: 'p', range: [0, 0.5], beats: board.beats.slice(0, 2) };
	const outside: DeckJson['segments'][number] = { ...board, id: 'outside', part: 'p', range: [0.5, 1], beats: [{ at: 0.8 }] };
	const { address } = selectRun(source({ ...four, segments: [first, outside] }), runOutput, { ...scope, address: { run } });
	const next: DeckJson = { ...four, segments: [
		{ ...first, range: [0, 0.2], beats: [{ at: 0.2 }] }, { ...first, id: 'tail', range: [0.2, 0.5], beats: [{ at: 0.5 }] },
		outside, { ...last, id: 'added' }
	] };
	expect(selectRun(source(next), runOutput, { ...scope, address }).source.opened).toMatchObject({
		deck: { segments: [{ id: 'b' }, { id: 'tail' }] }
	});
});

it('발표 주소 없이 출력할 때도 지워진 구성과 모두 제외한 구성을 구별한다', () => {
	const gone = runOutput.forOutput(source(deck).opened, 'gone');
	expect(gone).toMatchObject({ ok: false, errors: [{ message: runOutput.missing }] });
	const empty = runOutput.forOutput(source({ ...deck, segments: deck.segments.map(row => ({ ...row, skip: true })) }).opened, run);
	expect(empty).toMatchObject({ ok: false, errors: [{ message: runOutput.empty }] });
});
