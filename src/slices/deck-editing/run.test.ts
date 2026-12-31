import { expect, it } from 'vitest';
import type { DeckJson } from './format.wire.ts';
import { runOutput } from './output.client.ts';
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
	expect(withRun('/present?source=saved', { run: '' })).toBe('/present?source=saved&run=');
	expect(selectRun(source(deck), runOutput, { ...scope, address: { run: '' } }, true).choice).toBeUndefined();
	expect(selectRun(source({ ...deck, runs: [] }), runOutput, scope, true).choice).toBeUndefined();
});

it('이미 연 순서는 사본이나 다른 덱과 섞지 않는다. 구성이 지워지면 다시 고른다', async () => {
	const before = selectRun(source(deck), runOutput, { ...scope, address: { run } });
	expect(before.address.order).toBeTruthy();
	const copy = { ...deck, title: '미저장' };
	expect(selectRun(source(copy), runOutput, { ...scope, address: { run }, text: 'copy' }).source.opened).toMatchObject({ deck: { title: '미저장' } });
	const after = source({ ...deck, runs: [{ id: run, name: '요약', segments: ['a', 'b'] }] });
	expect(selectRun(after, runOutput, { ...scope, address: before.address }).source).toEqual(before.source);
	expect(selectRun(after, runOutput, { ...scope, address: { run } }).source.opened).toMatchObject({ deck: { segments: [{ id: 'a' }, { id: 'b' }] } });
	expect(selectRun(after, runOutput, { ...scope, page: '/w/test' + page, address: before.address }).choice).toBeDefined();
	expect(selectRun(after, runOutput, { ...scope, address: before.address, text: 'copy' }).choice).toBeDefined();
	const gone = selectRun(source({ ...deck, runs: [] }), runOutput, { ...scope, address: before.address });
	expect(await gone.choice?.text()).toContain(runOutput.missing);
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
