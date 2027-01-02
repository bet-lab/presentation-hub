/**
 * 고른 그림을 읽어 칸에 넣거나 자르기 창에 넘기는 차례. 편집기마다 하나이고 무대와 속성의 칸이 함께 쓴다. 파일과 크기를 읽는 동안에는
 * 덱도 화면도 바뀔 수 있으므로, 다 읽은 뒤 decide 가 쉬지 않고 확인하고 적용한다.
 */
import type { EditorActions, EditorView } from './editor.client.ts';
import { changeProp, propAt, sameSelection, type FieldPath } from './inspector.client.ts';
import type { MediaKind } from './media-kinds.client.ts';
import { pointerOf } from './overlay.values.ts';
import { cropOf, isCropped, sameShape, type Size } from './picture-crop.client.ts';
import { cropAt } from './picture-cells.client.ts';

export const CHANGED = '그사이 편집 내용이 바뀌어 그림을 넣지 않았습니다. 다시 넣으세요.';
/** 자르기 창에 자리를 내준 까닭 */
export const OUTRUN = '자르기 창에서 구도를 정하는 중이라 이 그림은 넣지 않았습니다. 다시 넣으세요.';
const SAME = '이미 들어 있는 그림입니다.';

/** 고른 그림의 끝. dropped 는 같은 칸에 나중 그림을 골랐거나 스스로 그만둔 것이라 알리지 않는다 */
export type Outcome =
	| { kind: 'placed'; before: EditorView; after: EditorView } | { kind: 'asked' } | { kind: 'refused'; reason: string } | { kind: 'dropped' };

/** 떠 있는 자르기 창. commit 은 창에서 정한 것을 덱에 적는다 */
export type Shown = { commit(change: () => string): string; closed(): void };
/** 창이 스스로를 차례에 알린다. 다른 창에 자리를 내줄 때 close 를 부른다 */
export type Show = (close: () => void) => Shown;
type Ask = (ref: string, show: Show) => boolean;

export type Choice = {
	/** 들어갈 칸. 새 상자나 새 항목이면 없고, 그때는 place 가 넣는다 */
	path?: FieldPath;
	/** 같은 자리인지 가리는 이름. 칸이 있으면 그 자리다 */
	spot?: string;
	/** 같은 자리에 먼저 고른 그림을 버린다. 아니면 앞 그림이 끝난 뒤에 이어서 넣는다 */
	replaces: boolean;
	source: { file: File; kind: MediaKind } | { ref: string };
	/** 칸을 정한 때의 편집 */
	start?: EditorView;
	place?(ref: string, view: EditorView): string;
	/** 이 칸의 자르기 창을 연다. 열 수 없으면 거짓이고, 그때는 무대의 창이 맡는다 */
	ask?: Ask;
	/** 파일을 다 읽었다. 크기는 아직 읽는 중일 수 있다 */
	read?(): void;
	/** 넣지 못한 까닭 */
	tell(reason: string): void;
};
/** outcome 은 끝난 뒤에만 있다. 읽을 것이 없으면 take 가 돌아올 때 이미 끝나 있다 */
export type Taken = { readonly outcome: Outcome | undefined; readonly done: Promise<Outcome>; cancel(): void; refuse(reason: string): void };

type Item = Choice & {
	order: number; at: string; start: EditorView; closed: string; ended: AbortController; outcome: Outcome | undefined;
	done: Promise<Outcome>; settle(outcome: Outcome): void;
};
type Read = { ok: true; ref: string } | { ok: false; message: string };

/** 그림의 크기. 읽지 못하면 null 이다 */
export async function pictureSize(actions: { unsent: EditorActions['unsent'] }, target: string): Promise<Size | null> {
	const file = actions.unsent(target);
	const url = file ? URL.createObjectURL(file) : '/media/' + target.slice(6);
	const image = new Image();
	image.src = url;
	try {
		await image.decode();
		const { naturalWidth: w, naturalHeight: h } = image;
		// 폭이나 높이를 적지 않은 SVG 는 비트맵으로 받지 못한다
		const own = await createImageBitmap(image, 0, 0, 1, 1).then((bitmap) => { bitmap.close(); return true; }, () => false);
		return w > 0 && h > 0 ? { w, h, own } : null;
	} catch {
		return null;
	} finally {
		if (file) URL.revokeObjectURL(url);
	}
}

export type PictureTurns = ReturnType<typeof createPictureTurns>;

export function createPictureTurns(actions: EditorActions, stage: {
	/** 무대가 지금 그림을 받을 수 없는 까닭 */
	closed(): string;
	/** 무대의 자르기 창을 연다 */
	ask(path: FieldPath, ref: string, show: Show): boolean;
}, sizeOf: (ref: string) => Promise<Size | null> = (ref) => pictureSize(actions, ref)) {
	let count = 0;
	/** 아직 끝나지 않은 그림을 고른 차례로 */
	const waiting = new Set<Item>();
	let shown: { at: string; close(): void; tell?(reason: string): void; gone: Promise<void>; left(): void } | null = null;

	/** 창을 띄운 것 가운데 가장 나중 차례. 그 창을 닫은 뒤에도 앞 그림은 창을 띄우지 않는다 */
	let latest = 0;

	/** 넣은 그림은 다른 칸을 옮기지 않으므로, 바로 그 편집을 기준으로 기다리던 그림만 넣은 직후에서 이어 간다 */
	function commit(change: () => string): string {
		const before = actions.current();
		const issue = change();
		const after = actions.current();
		if (!issue) for (const item of waiting) if (sameSelection(item.start, before)) item.start = after;
		return issue;
	}

	/** 떠 있던 창을 닫는다. 다른 칸의 그림을 정하던 창이면 그 그림은 까닭을 알린다 */
	function yieldTo(at: string) {
		const last = shown;
		if (!last) return;
		shown = null;
		last.close();
		last.left();
		if (last.at !== at) last.tell?.(OUTRUN);
	}

	function show(at: string, order: number, close: () => void, tell?: (reason: string) => void): Shown {
		yieldTo(at);
		const { promise: gone, resolve: left } = Promise.withResolvers<void>();
		const mine = { at, close, tell, gone, left };
		shown = mine;
		latest = order;
		return { commit, closed() { if (shown === mine) { shown = null; left(); } } };
	}

	/** 읽기를 마친 그림의 끝을 정한다. 확인한 것이 적용할 때도 참이도록 여기서는 기다리지 않는다 */
	function decide(item: Item, ready: Read, reshaped: boolean): Outcome {
		const refused = (reason: string): Outcome => ({ kind: 'refused', reason });
		const before = actions.current(), closed = stage.closed();
		// 고를 때 이미 하던 일은 속성의 칸을 막지 않는다
		if (closed && closed !== item.closed) return refused(closed);
		if (!sameSelection(item.start, before) || !before.segment) return refused(CHANGED);
		if (!ready.ok) return refused(ready.message);
		const { ref } = ready, { path } = item;
		if (path && propAt(before.segment.props, path) === ref) return refused(SAME);
		if (path && reshaped) {
			if (latest > item.order) return refused(OUTRUN);
			yieldTo(item.at);
			const open: Show = (close) => show(item.at, item.order, close, item.tell);
			return item.ask?.(ref, open) || stage.ask(path, ref, open) ? { kind: 'asked' } : refused(CHANGED);
		}
		const issue = commit(() => path ? changeProp({ view: before, actions }, path, ref) : item.place?.(ref, before) ?? CHANGED);
		return issue ? refused(issue) : { kind: 'placed', before, after: actions.current() };
	}

	async function readFile(item: Item, file: File, kind: MediaKind): Promise<Read> {
		for (;;) {
			const { start } = item;
			const ready = await actions.media(file, item.ended.signal, kind).catch(() => ({ ok: false as const, message: '파일을 읽지 못했습니다. 다시 고르세요.' }));
			// 읽는 사이 앞의 그림이 들어가 편집이 바뀌었으면 세션이 읽은 것을 버린다. 이 그림은 그 편집에서 이어 가므로 다시 읽는다.
			if (ready.ok || item.outcome || start === item.start) return ready;
		}
	}

	async function run(item: Item, earlier: Item[]) {
		const { source, path } = item;
		const ready = 'ref' in source ? { ok: true as const, ref: source.ref } : await readFile(item, source.file, source.kind);
		if (item.outcome) return;
		item.read?.();
		let reshaped = false;
		const own = path && ready.ok ? cropAt(item.start, item.at) : null, crop = own && cropOf(own.item);
		if (ready.ok && own && crop && isCropped(crop)) {
			const [old, fresh] = await Promise.all([sizeOf(String(own.item[own.fields.media])), sizeOf(ready.ref)]);
			reshaped = !old || !fresh || !sameShape(old, fresh);
		}
		for (const { done } of earlier) await done;
		// 창에서 구도를 정하는 동안 덱을 바꾸면 그 창이 쓸모없어진다. 창이 필요 없는 그림은 닫힌 뒤에 넣는다.
		while (ready.ok && !reshaped && shown && !item.outcome) await shown.gone;
		if (!item.outcome) item.settle(decide(item, ready, reshaped));
	}

	return {
		/** 고른 그림을 받는다. 끝은 넣음, 자르기 창, tell 로 알림 가운데 하나다 */
		take(pick: Choice): Taken {
			const at = pick.path ? pointerOf(pick.path) : pick.spot ?? '';
			const earlier = [...waiting].filter((other) => other.at === at);
			if (pick.replaces) {
				for (const other of earlier.splice(0)) other.settle({ kind: 'dropped' });
				if (shown?.at === at) yieldTo(at);
			}
			const { promise: done, resolve } = Promise.withResolvers<Outcome>();
			const item: Item = {
				...pick, at, order: ++count, start: pick.start ?? actions.current(), closed: stage.closed(), ended: new AbortController(), outcome: undefined, done,
				settle(outcome) {
					if (item.outcome) return;
					item.outcome = outcome;
					waiting.delete(item);
					item.ended.abort();
					if (outcome.kind === 'refused') item.tell(outcome.reason);
					resolve(outcome);
				}
			};
			waiting.add(item);
			void run(item, earlier);
			return {
				get outcome() { return item.outcome; }, done,
				cancel: () => item.settle({ kind: 'dropped' }), refuse: (reason) => item.settle({ kind: 'refused', reason })
			};
		},
		/** 사람이 「자르기」를 눌러 창을 연다. 같은 칸에 먼저 고른 그림은 넣지 않고 알린다 */
		open(path: FieldPath): Show {
			const at = pointerOf(path);
			return (close) => {
				for (const other of [...waiting]) if (other.at === at) other.settle({ kind: 'refused', reason: OUTRUN });
				return show(at, ++count, close);
			};
		},
		dispose() {
			for (const item of [...waiting]) item.settle({ kind: 'dropped' });
		}
	};
}
