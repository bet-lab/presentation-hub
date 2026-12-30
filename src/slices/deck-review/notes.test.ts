/** 적어 둔 고칠 점은 새로 고쳐도 그 탭에 남고, 보낸 글만 지운다. */
import { expect, it } from 'vitest';
import { createNotes, doubted, type NotesState } from './notes.client.ts';

function storage(first: Record<string, string> = {}) {
	const kept = new Map(Object.entries(first));
	return {
		kept, getItem: (key: string) => kept.get(key) ?? null,
		setItem: (key: string, value: string) => { kept.set(key, value); }, removeItem: (key: string) => { kept.delete(key); }
	};
}
const place = (segment: string) => ({ deck: 'talk', segment, number: 3, title: '제목 ' + segment });
const spot = (segment: string, stop = 0) => ({ ...place(segment), stop, beat: stop ? 0.5 : null });
const EMPTY = { notes: [], drafts: {}, unsure: [] };

function notebook(store: ReturnType<typeof storage> | null, name = 'new-look') {
	const states: NotesState[] = [];
	return { notes: createNotes(name, store, (state) => states.push(state)), state: () => states[states.length - 1], states };
}

it('적은 글과 쓰던 글이 새로 고친 뒤에도 남고, 다른 실험의 것과 섞이지 않는다', () => {
	const store = storage();
	const first = notebook(store);
	first.notes.write(place('one'), '글을 줄여');
	expect(first.notes.add(spot('one', 2), '  글을 줄여 주세요.\n두 줄로  ')).toBe(true);
	first.notes.write(place('two'), '쓰던 글');
	expect(first.state()).toMatchObject({
		notes: [{ segment: 'one', stop: 2, beat: 0.5, text: '글을 줄여 주세요.\n두 줄로', gone: false }],
		// 목록에서 빠진 구간의 글도 어느 구간의 것인지 알 수 있어야 한다
		drafts: { 'talk/two': { deck: 'talk', segment: 'two', number: 3, title: '제목 two', text: '쓰던 글' } }
	});

	const again = notebook(store);
	expect(again.state()).toEqual(first.state());
	again.notes.add(spot('two'), '하나 더');
	expect(new Set(again.state().notes.map(({ id }) => id)).size).toBe(2);
	expect(notebook(store, 'other').state()).toEqual(EMPTY);
});

it('빈 글은 적지 않고, 한 번에 보낼 수 있는 수까지만 적는다', () => {
	const { notes, state } = notebook(storage());
	expect(notes.add(spot('one'), ' \n ')).toBe(false);
	for (let count = 0; count < 50; count++) expect(notes.add(spot('one'), '글 ' + count)).toBe(true);
	notes.write(place('one'), '쉰한째');
	expect(notes.add(spot('one'), '쉰한째')).toBe(false);
	expect(state().notes).toHaveLength(50);
	expect(Object.values(state().drafts).map(({ text }) => text)).toEqual(['쉰한째']);
});

it('보낸 글만 지운다. 보내는 동안 적은 글과 쓰던 글은 남긴다', () => {
	const store = storage();
	const { notes, state } = notebook(store);
	notes.add(spot('one'), '보낸 글');
	const sent = state().notes;
	notes.sending(sent);
	notes.add(spot('two'), '그사이 적은 글');
	notes.write(place('one'), '쓰던 글');
	notes.sent(sent);
	expect(state()).toMatchObject({ notes: [{ text: '그사이 적은 글' }], drafts: { 'talk/one': { text: '쓰던 글' } }, unsure: [] });
	notes.remove(state().notes[0]);
	expect(state().notes).toEqual([]);
	notes.write(place('one'), '');
	expect(state().drafts).toEqual({});
	expect(store.kept.size).toBe(0);
});

it('갈 곳이 없던 글을 표시하고, 다시 보낼 때 표시를 걷는다', () => {
	const { notes, state } = notebook(storage());
	notes.add(spot('one'), '하나');
	notes.add(spot('two'), '둘');
	notes.refused([{ deck: 'talk', segment: 'two' }]);
	expect(state().notes.map(({ gone }) => gone)).toEqual([false, true]);
	notes.sending(state().notes);
	expect(state().notes.map(({ gone }) => gone)).toEqual([false, false]);
	notes.clear();
	expect(state()).toEqual(EMPTY);
});

it('보내고 답을 받지 못한 글은 새로 연 화면도 안다. 거절당했거나 지운 글은 거기에 들지 않는다', () => {
	const store = storage();
	const first = notebook(store);
	first.notes.add(spot('one'), '하나');
	first.notes.add({ ...spot('two'), deck: 'other' }, '둘');
	expect(doubted(first.state())).toEqual([]);
	first.notes.sending(first.state().notes);
	first.notes.add({ ...spot('three'), deck: 'third' }, '보내는 동안 적은 글');

	const again = notebook(store);
	expect(doubted(again.state())).toEqual(['talk', 'other']);
	// 지운 글의 번호를 새 글이 이어 써도 보낸 글이 아니다
	again.notes.remove(again.state().notes[2]);
	again.notes.remove(again.state().notes[1]);
	again.notes.add({ ...spot('four'), deck: 'fourth' }, '새로 적은 글');
	expect(doubted(again.state())).toEqual(['talk']);
	again.notes.refused([]);
	expect(doubted(notebook(store).state())).toEqual([]);
});

it('화면을 닫은 뒤에 온 답은 저장된 글만 고친다. 그사이 새로 연 화면이 적은 글은 지우지 않는다', () => {
	const store = storage();
	const first = notebook(store);
	first.notes.add(spot('one'), '보낸 글');
	const sent = first.state().notes;
	first.notes.sending(sent);
	first.notes.close();
	const again = notebook(store);
	again.notes.write(place('two'), '돌아와서 쓰는 글');
	const told = first.states.length;
	first.notes.sent(sent);
	expect(first.states).toHaveLength(told);
	expect(notebook(store).state()).toMatchObject({ notes: [], drafts: { 'talk/two': { text: '돌아와서 쓰는 글' } }, unsure: [] });
});

it('저장소를 쓸 수 없거나 담긴 글의 꼴이 달라도 적을 수 있다', () => {
	const full = { ...storage(), setItem: () => { throw new Error('가득 참'); } };
	for (const store of [null, full, storage({ 'hub-review:new-look': '{"v":1,"notes":[{"id":"x"}]}' }), storage({ 'hub-review:new-look': '{' })]) {
		const { notes, state } = notebook(store);
		expect(state()).toEqual(EMPTY);
		expect(notes.add(spot('one'), '적은 글')).toBe(true);
		expect(state().notes).toHaveLength(1);
	}
});

it('첫 선택 때의 실험과 참고 표시가 쓰는 중에도 남긴 뒤에도 새로 고침을 견딘다', () => {
	const store = storage();
	const region = { x: 20, y: 40, w: 64, h: 32 };
	const focus = { stop: 1, beat: 0.5, revision: 'a'.repeat(40), generation: 'c'.repeat(16), picture: 'e'.repeat(64),
		marks: [{ n: 1, region, object: { name: '제목', from: '/title', data: { 글: '제목' }, code: { file: 'a', line: 8 } } }],
		reference: { segment: 'one', canvas: { w: 1280, h: 720 }, marks: [{ n: 2, region }], revision: 'b'.repeat(40), generation: 'd'.repeat(16), picture: 'f'.repeat(64) } };
	const text = '①을 ②처럼';
	const marked = { ...place('one'), focus };
	notebook(store).notes.write(marked, text);
	const again = notebook(store);
	expect(again.state().drafts['talk/one']).toEqual({ ...marked, text });
	again.notes.add({ ...spot('one', 1), focus }, text);
	expect(notebook(store).state().notes[0]).toMatchObject({ ...marked, text, stop: 1, beat: 0.5 });
});

it('한 구간에 남긴 여러 메모 가운데 문제가 있는 번호만 다시 고르게 한다', () => {
	const { notes, state } = notebook(storage());
	notes.add(spot('one'), '글');
	notes.add(spot('one', 1), '①을 옮겨 주세요');
	notes.sending(state().notes);
	notes.refused([{ deck: 'talk', segment: 'one', index: 1 }]);
	expect(state().notes.map(({ gone }) => gone)).toEqual([false, true]);
});

it('늦은 성공 답은 같은 글과 번호를 재사용해 다른 곳에 적은 새 메모를 지우지 않는다', () => {
	const store = storage();
	const first = notebook(store);
	const focus = { revision: 'a'.repeat(40), generation: 'c'.repeat(16), stop: 0, beat: null,
		marks: [{ n: 1, region: { x: 20, y: 40, w: 64, h: 32 } }] };
	first.notes.add({ ...spot('one'), focus }, '①을 지워 주세요');
	const sent = first.state().notes;
	first.notes.sending(sent);
	first.notes.close();
	const again = notebook(store);
	again.notes.remove(again.state().notes[0]);
	const moved = { ...focus, marks: [{ n: 1, region: { x: 80, y: 100, w: 30, h: 40 } }] };
	again.notes.add({ ...spot('one'), focus: moved }, '①을 지워 주세요');
	first.notes.sent(sent);
	expect(notebook(store).state().notes).toMatchObject([{ focus: moved }]);
});
