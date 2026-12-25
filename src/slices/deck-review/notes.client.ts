/** 보내기 전의 고칠 점이다. 실험마다 이 탭에만 두고, 새로 고쳐도 남는다. 탭을 닫으면 사라진다. */
import * as v from 'valibot';

/** 서버가 한 번에 받는 수다. */
export const MOST = 50;

const note = v.object({
	id: v.number(), deck: v.string(), segment: v.string(), number: v.number(), title: v.string(), stop: v.number(), beat: v.nullable(v.number()),
	text: v.string(), gone: v.boolean()
});
const saved = v.object({ v: v.literal(1), notes: v.array(note), drafts: v.record(v.string(), v.string()) });

/** beat는 멈춤점의 진행도이고 도착이면 null이다. gone이면 실험에서 가리킬 구간을 찾지 못한 글이다. */
export type Note = v.InferOutput<typeof note>;
export type NotesState = { notes: Note[]; drafts: Record<string, string> };
type Spot = Omit<Note, 'id' | 'text' | 'gone'>;
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export const draftKey = (deck: string, segment: string) => deck + '/' + segment;

/** 저장소를 막은 브라우저에서는 읽기만 해도 던진다. */
export function tabStorage(): Store | null {
	try {
		return window.sessionStorage;
	} catch {
		return null;
	}
}

export function createNotes(name: string, store: Store | null, publish: (state: NotesState) => void) {
	const key = 'hub-review:' + name;
	let state = restore();
	publish(state);

	function restore(): NotesState {
		try {
			const result = v.safeParse(saved, JSON.parse(store?.getItem(key) ?? 'null'));
			if (result.success) return { notes: result.output.notes, drafts: result.output.drafts };
		} catch {
			// 읽을 수 없는 글은 없는 것으로 본다.
		}
		return { notes: [], drafts: {} };
	}

	function put(next: Partial<NotesState>) {
		state = { ...state, ...next };
		publish(state);
		try {
			if (state.notes.length || Object.keys(state.drafts).length) store?.setItem(key, JSON.stringify({ v: 1, ...state }));
			else store?.removeItem(key);
		} catch {
			// 저장소가 가득 차도 화면에 적은 글은 남아 있다.
		}
	}
	const without = (key: string) => Object.fromEntries(Object.entries(state.drafts).filter(([draft]) => draft !== key));

	return {
		write(deck: string, segment: string, text: string) {
			const key = draftKey(deck, segment);
			put({ drafts: { ...without(key), ...(text && { [key]: text }) } });
		},
		/** 적은 글은 목록으로 옮기고 쓰던 자리를 비운다. */
		add(spot: Spot, text: string): boolean {
			const words = text.trim().toWellFormed();
			if (!words || state.notes.length >= MOST) return false;
			const id = 1 + Math.max(0, ...state.notes.map(({ id }) => id));
			put({ notes: [...state.notes, { ...spot, id, text: words, gone: false }], drafts: without(draftKey(spot.deck, spot.segment)) });
			return true;
		},
		remove(note: Note) { put({ notes: state.notes.filter(({ id }) => id !== note.id) }); },
		sent(notes: readonly Note[]) {
			const ids = new Set(notes.map(({ id }) => id));
			put({ notes: state.notes.filter(({ id }) => !ids.has(id)) });
		},
		lost(gone: readonly { deck: string; segment: string }[]) {
			put({ notes: state.notes.map((note) => ({ ...note, gone: gone.some(({ deck, segment }) => deck === note.deck && segment === note.segment) })) });
		},
		clear() { put({ notes: [], drafts: {} }); }
	};
}
