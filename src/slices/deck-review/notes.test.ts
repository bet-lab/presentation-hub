/** 적어 둔 고칠 점은 새로 고쳐도 그 탭에 남고, 보낸 글만 지운다. */
import { expect, it } from 'vitest';
import { createNotes, type NotesState } from './notes.client.ts';

function storage(first: Record<string, string> = {}) {
	const kept = new Map(Object.entries(first));
	return {
		kept, getItem: (key: string) => kept.get(key) ?? null,
		setItem: (key: string, value: string) => { kept.set(key, value); }, removeItem: (key: string) => { kept.delete(key); }
	};
}
const spot = (segment: string, stop = 0) => ({ deck: 'talk', segment, number: 3, title: '제목 ' + segment, stop, beat: stop ? 0.5 : null });

function notebook(store: ReturnType<typeof storage> | null, name = 'new-look') {
	const states: NotesState[] = [];
	return { notes: createNotes(name, store, (state) => states.push(state)), state: () => states[states.length - 1] };
}

it('적은 글과 쓰던 글이 새로 고친 뒤에도 남고, 다른 실험의 것과 섞이지 않는다', () => {
	const store = storage();
	const first = notebook(store);
	first.notes.write('talk', 'one', '글을 줄여');
	expect(first.notes.add(spot('one', 2), '  글을 줄여 주세요.\n두 줄로  ')).toBe(true);
	first.notes.write('talk', 'two', '쓰던 글');
	expect(first.state()).toMatchObject({ notes: [{ segment: 'one', stop: 2, beat: 0.5, text: '글을 줄여 주세요.\n두 줄로', gone: false }], drafts: { 'talk/two': '쓰던 글' } });

	const again = notebook(store);
	expect(again.state()).toEqual(first.state());
	again.notes.add(spot('two'), '하나 더');
	expect(new Set(again.state().notes.map(({ id }) => id)).size).toBe(2);
	expect(notebook(store, 'other').state()).toEqual({ notes: [], drafts: {} });
});

it('빈 글은 적지 않고, 한 번에 보낼 수 있는 수까지만 적는다', () => {
	const { notes, state } = notebook(storage());
	expect(notes.add(spot('one'), ' \n ')).toBe(false);
	for (let count = 0; count < 50; count++) expect(notes.add(spot('one'), '글 ' + count)).toBe(true);
	notes.write('talk', 'one', '쉰한째');
	expect(notes.add(spot('one'), '쉰한째')).toBe(false);
	expect(state().notes).toHaveLength(50);
	expect(state().drafts).toEqual({ 'talk/one': '쉰한째' });
});

it('보낸 글만 지운다. 보내는 동안 적은 글과 쓰던 글은 남긴다', () => {
	const store = storage();
	const { notes, state } = notebook(store);
	notes.add(spot('one'), '보낸 글');
	const sent = state().notes;
	notes.add(spot('two'), '그사이 적은 글');
	notes.write('talk', 'one', '쓰던 글');
	notes.sent(sent);
	expect(state()).toMatchObject({ notes: [{ text: '그사이 적은 글' }], drafts: { 'talk/one': '쓰던 글' } });
	notes.remove(state().notes[0]);
	expect(state().notes).toEqual([]);
	notes.write('talk', 'one', '');
	expect(state().drafts).toEqual({});
	expect(store.kept.size).toBe(0);
});

it('갈 곳이 없던 글을 표시하고, 다시 보낼 때 표시를 걷는다', () => {
	const { notes, state } = notebook(storage());
	notes.add(spot('one'), '하나');
	notes.add(spot('two'), '둘');
	notes.lost([{ deck: 'talk', segment: 'two' }]);
	expect(state().notes.map(({ gone }) => gone)).toEqual([false, true]);
	notes.lost([]);
	expect(state().notes.map(({ gone }) => gone)).toEqual([false, false]);
	notes.clear();
	expect(state()).toEqual({ notes: [], drafts: {} });
});

it('저장소를 쓸 수 없거나 담긴 글의 꼴이 달라도 적을 수 있다', () => {
	const full = { ...storage(), setItem: () => { throw new Error('가득 참'); } };
	for (const store of [null, full, storage({ 'hub-review:new-look': '{"v":1,"notes":[{"id":"x"}]}' }), storage({ 'hub-review:new-look': '{' })]) {
		const { notes, state } = notebook(store);
		expect(state()).toEqual({ notes: [], drafts: {} });
		expect(notes.add(spot('one'), '적은 글')).toBe(true);
		expect(state().notes).toHaveLength(1);
	}
});
