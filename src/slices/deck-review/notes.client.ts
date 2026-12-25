/** 보내기 전의 고칠 점이다. 실험마다 이 탭에만 두고, 새로 고쳐도 남는다. 탭을 닫으면 사라진다. */
import * as v from 'valibot';

/** 서버가 한 번에 받는 수다. */
export const MOST = 50;

const place = { deck: v.string(), segment: v.string(), number: v.number(), title: v.string() };
const note = v.object({ ...place, id: v.number(), stop: v.number(), beat: v.nullable(v.number()), text: v.string(), gone: v.boolean() });
const draft = v.object({ ...place, text: v.string() });
const saved = v.object({ v: v.literal(1), notes: v.array(note), drafts: v.record(v.string(), draft), unsure: v.array(v.number()) });

/** beat는 멈춤점의 진행도이고 도착이면 null이다. gone이면 실험에서 가리킬 구간을 찾지 못한 글이다. */
export type Note = v.InferOutput<typeof note>;
/** 남기기 전에 쓰던 글이다. 그 구간이 목록에서 빠져도 어느 구간의 글인지 알 수 있게 번호와 제목을 함께 둔다. */
export type Draft = v.InferOutput<typeof draft>;
/** unsure는 보내기 시작했지만 아직 답을 받지 못한 글의 번호다. */
export type NotesState = { notes: Note[]; drafts: Record<string, Draft>; unsure: number[] };
type Place = Omit<Draft, 'text'>;
type Spot = Omit<Note, 'id' | 'text' | 'gone'>;
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export const placeKey = (deck: string, segment: string) => deck + '/' + segment;
/** 남았는지 모르는 글이 있는 덱이다. */
export const doubted = ({ notes, unsure }: NotesState) => [...new Set(notes.filter(({ id }) => unsure.includes(id)).map(({ deck }) => deck))];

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
	let closed = false;
	let state = restore();
	publish(state);

	function restore(): NotesState {
		try {
			const result = v.safeParse(saved, JSON.parse(store?.getItem(key) ?? 'null'));
			if (result.success) {
				const { notes, drafts, unsure } = result.output;
				return { notes, drafts, unsure };
			}
		} catch {
			// 읽을 수 없는 글은 없는 것으로 본다.
		}
		return { notes: [], drafts: {}, unsure: [] };
	}

	function put(change: (now: NotesState) => Partial<NotesState>) {
		// 보내는 사이에 화면을 떠났다 돌아왔으면 새 화면이 적은 글이 있다. 늦게 온 답은 저장된 것에서 고친다.
		if (closed) state = restore();
		state = { ...state, ...change(state) };
		if (!closed) publish(state);
		try {
			if (state.notes.length || Object.keys(state.drafts).length) store?.setItem(key, JSON.stringify({ v: 1, ...state }));
			else store?.removeItem(key);
		} catch {
			// 저장소가 가득 차도 화면에 적은 글은 남아 있다.
		}
	}
	const without = (drafts: NotesState['drafts'], key: string) => Object.fromEntries(Object.entries(drafts).filter(([draft]) => draft !== key));

	return {
		write({ deck, segment, number, title }: Place, text: string) {
			const key = placeKey(deck, segment);
			put(({ drafts }) => ({ drafts: { ...without(drafts, key), ...(text && { [key]: { deck, segment, number, title, text } }) } }));
		},
		/** 적은 글은 목록으로 옮기고 쓰던 자리를 비운다. */
		add(spot: Spot, text: string): boolean {
			const words = text.trim().toWellFormed();
			if (!words || state.notes.length >= MOST) return false;
			const id = 1 + Math.max(0, ...state.notes.map(({ id }) => id));
			put(({ notes, drafts }) => ({ notes: [...notes, { ...spot, id, text: words, gone: false }], drafts: without(drafts, placeKey(spot.deck, spot.segment)) }));
			return true;
		},
		remove({ id }: Note) {
			put(({ notes, unsure }) => ({ notes: notes.filter((note) => note.id !== id), unsure: unsure.filter((sent) => sent !== id) }));
		},
		/** 보내기 바로 앞에 적어 둔다. 답을 받기 전에 새로 고치면 다시 보내기 전에 확인하게 한다. */
		sending(sent: readonly Note[]) {
			put(({ notes }) => ({ notes: notes.map((note) => ({ ...note, gone: false })), unsure: sent.map(({ id }) => id) }));
		},
		sent(sent: readonly Note[]) {
			// 지운 글의 번호는 새 글이 이어 쓸 수 있어 글까지 견준다.
			const same = (note: Note) => sent.some(({ id, text }) => id === note.id && text === note.text);
			put(({ notes }) => ({ notes: notes.filter((note) => !same(note)), unsure: [] }));
		},
		/** 서버가 저장하지 않았다고 답했다. */
		refused(gone: readonly { deck: string; segment: string }[]) {
			put(({ notes }) => ({
				notes: notes.map((note) => ({ ...note, gone: gone.some(({ deck, segment }) => deck === note.deck && segment === note.segment) })), unsure: []
			}));
		},
		clear() { put(() => ({ notes: [], drafts: {}, unsure: [] })); },
		close() { closed = true; }
	};
}
