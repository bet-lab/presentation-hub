/** 보내기 전의 고칠 점이다. 실험마다 이 탭에만 두고, 새로 고쳐도 남는다. 탭을 닫으면 사라진다. */
import * as v from 'valibot';
import { same } from './changed-values.wire.ts';

/** 서버가 한 번에 받는 수다. */
export const MOST = 50;

const line = { file: v.string(), line: v.number() };
const mark = v.strictObject({
	n: v.pipe(v.number(), v.safeInteger(), v.minValue(1), v.maxValue(20)),
	region: v.strictObject({ x: v.number(), y: v.number(), w: v.number(), h: v.number() }),
	object: v.exactOptional(v.strictObject({
		name: v.string(), id: v.exactOptional(v.string()), from: v.exactOptional(v.string()), data: v.exactOptional(v.record(v.string(), v.string())),
		code: v.exactOptional(v.strictObject({ ...line, nth: v.exactOptional(v.number()), of: v.exactOptional(v.number()), by: v.exactOptional(v.array(v.strictObject(line))) }))
	}))
});
/** 예전 초안은 그림 식별자가 없으므로 그때의 커밋에서만 표시를 겹친다. */
const source = {
	revision: v.string(), generation: v.string(), picture: v.exactOptional(v.pipe(v.string(), v.regex(/^[a-f0-9]{64}$/))),
	marks: v.pipe(v.array(mark), v.maxLength(20))
};
const focus = v.strictObject({
	...source, stop: v.number(), beat: v.nullable(v.number()), compared: v.exactOptional(v.number()),
	reference: v.exactOptional(v.strictObject({
		...source, segment: v.string(), beat: v.exactOptional(v.number()), canvas: v.strictObject({ w: v.number(), h: v.number() })
	}))
});
/** 표시의 번호는 두 그림이 함께 쓴다. 비교에서 보던 자리가 실험의 마지막 장면을 넘었으면 compared에 남긴다. */
export type Focus = v.InferOutput<typeof focus>;
/** 요청 파일과 같은 번호·영역·물체의 기록이다. */
export type Mark = v.InferOutput<typeof mark>;
const place = { deck: v.string(), segment: v.string(), number: v.number(), title: v.string(), focus: v.exactOptional(focus) };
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

/** 같은 실험의 글만 탭에 보존한다. 저장소를 쓸 수 없을 때도 쓰던 글은 화면에 남긴다. */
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
		/** 표시가 있으면 클릭한 자리도 글과 함께 저장한다. 글을 비우면 그 구간의 초안을 지운다. */
		write({ deck, segment, number, title, focus }: Place, text: string) {
			const key = placeKey(deck, segment);
			const draft = { deck, segment, number, title, text, ...(focus && { focus }) };
			put(({ drafts }) => ({ drafts: { ...without(drafts, key), ...(text && { [key]: draft }) } }));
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
		/** 다른 초안을 덮어쓰지 않고, 대상을 다시 고를 글을 초안으로 되돌린다. */
		resume({ id, deck, segment, number, title, focus, text }: Note) {
			const key = placeKey(deck, segment);
			if (state.drafts[key] || state.unsure.includes(id)) return;
			put(({ notes, drafts }) => ({
				notes: notes.filter((note) => note.id !== id), drafts: { ...drafts, [key]: { deck, segment, number, title, ...(focus && { focus }), text } }
			}));
		},
		/** 보내기 바로 앞에 적어 둔다. 답을 받기 전에 새로 고치면 다시 보내기 전에 확인하게 한다. */
		sending(sent: readonly Note[]) {
			put(({ notes }) => ({ notes: notes.map((note) => ({ ...note, gone: false })), unsure: sent.map(({ id }) => id) }));
		},
		/** 늦은 성공 답에서 번호와 글이 같더라도 그림을 다시 고른 메모는 남긴다. */
		sent(sent: readonly Note[]) {
			const delivered = (note: Note) => sent.some((original) => original.id === note.id && original.text === note.text &&
				original.deck === note.deck && original.segment === note.segment && original.beat === note.beat && same(original.focus, note.focus));
			put(({ notes }) => ({ notes: notes.filter((note) => !delivered(note)), unsure: [] }));
		},
		/** 서버가 저장하지 않았다고 답했다. */
		refused(gone: readonly { deck: string; segment: string; index?: number }[]) {
			put(({ notes, unsure }) => ({
				notes: notes.map((note) => ({ ...note, gone: gone.some(({ deck, segment, index }) =>
					deck === note.deck && segment === note.segment && (index === undefined || unsure[index] === note.id)) })), unsure: []
			}));
		},
		clear() { put(() => ({ notes: [], drafts: {}, unsure: [] })); },
		close() { closed = true; }
	};
}
