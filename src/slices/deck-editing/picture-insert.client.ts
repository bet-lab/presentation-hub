/** 붙여넣거나 무대에 놓은 그림 파일을 넣을 곳을 정하고 넣는다. 파일은 속성의 매체 칸과 같은 길(actions.media)로 읽어 다음 저장에 싣는다. */
import type { EditorActions, EditorView } from './editor.client.ts';
import type { PlaceJson } from './element-tool.wire.ts';
import type { JsonObject, JsonValue } from './format.wire.ts';
import { newBox, sceneSpace, type Point } from './free-layout.client.ts';
import { changeProp, mediaKind, propAt, sameSelection, type FieldPath } from './inspector.client.ts';
import { cropItem, type CropItem } from './picture-crop.client.ts';
import { formatRefusal, typesFor, type MediaKind } from './media-kinds.client.ts';
import { pointerOf } from './overlay.values.ts';
import { claim, OUTRUN, takeTurn, type Turn } from './picture-turns.client.ts';
import type { FieldJson, MediaFormats } from './ports.ts';
import { isJsonObject } from './props.values.ts';

/** crop 은 그 칸이 구도와 함께 묶여 있을 때의 묶음이다 */
type Cell = { path: FieldPath; kind: MediaKind; crop: CropItem | null };
/** 그림이 들어갈 곳. 자유 배치에서는 새 상자를 만든다 */
export type PictureSpot = { kind: 'box' } | { kind: 'cell'; path: FieldPath };

const CHANGED = '그사이 편집 내용이 바뀌어 그림을 넣지 않았습니다. 다시 넣으세요.';

/** 장면이 선언한 매체 칸 가운데 속성에 보이는 것 */
function mediaCells(field: FieldJson, value: JsonValue | undefined, path: FieldPath, name: string, crop: CropItem | null, branch?: string): Cell[] {
	if (field.kind === 'list' && Array.isArray(value)) {
		return value.flatMap((item, index) => mediaCells(field.item, item, [...path, index], name, null, branch));
	}
	if (field.kind === 'variant' && isJsonObject(value)) {
		const tag = String(value[field.tag]);
		return groupCells(field.cases[tag] ?? {}, value, path, tag);
	}
	return field.kind === 'media' && typeof value === 'string' ? [{ path, kind: mediaKind(field.label, name, branch), crop }] : [];
}

function groupCells(fields: Record<string, FieldJson>, item: JsonObject, path: FieldPath, branch?: string): Cell[] {
	const crop = cropItem(fields, item, path);
	return Object.entries(fields).flatMap(([key, field]) => mediaCells(field, item[key], [...path, key], key, crop, branch));
}

function cellsOf({ segment, generation }: Pick<EditorView, 'segment' | 'generation'>): Cell[] {
	const scene = generation.sceneMetas.scenes.find(({ id, version }) => id === segment?.scene && version === segment.sceneVersion);
	return segment ? groupCells(scene?.fields ?? {}, segment.props, []) : [];
}

/** 그 그림 칸이 구도와 함께 묶여 있으면 그 묶음 */
export const cropAt = (view: Pick<EditorView, 'segment' | 'generation'>, at: string): CropItem | null =>
	cellsOf(view).find(({ path }) => pointerOf(path) === at)?.crop ?? null;

/** 그림을 넣을 곳. 정할 수 없으면 그 까닭이다. picked는 무대에서 고른 요소의 자리다 */
export function pictureSpot(view: Pick<EditorView, 'segment' | 'generation'>, picked: PlaceJson | null): PictureSpot | string {
	const { segment, generation } = view;
	if (!segment) return '그림을 넣을 슬라이드를 먼저 추가하세요.';
	const free = segment.scene === 'free-layout' && generation.sceneMetas.scenes.some(({ id, version }) => id === segment.scene && version === segment.sceneVersion);
	if (free) return { kind: 'box' };
	const cells = cellsOf(view);
	// 장면이 그림 칸 대신 그 칸을 품은 항목의 자리를 적었을 수 있다.
	const chosen = picked ? cells.filter(({ path }) => (pointerOf(path) + '/').startsWith(picked.at + '/')) : [];
	if (chosen.length === 1 && chosen[0]?.kind === 'video') return '고른 칸은 영상 칸이라 그림을 넣을 수 없습니다.';
	const pictures = chosen.length === 1 ? chosen : cells.filter(({ kind }) => kind !== 'video');
	const [only] = pictures;
	if (!only) return '이 슬라이드에는 그림을 넣을 칸이 없습니다.';
	if (pictures.length === 1) return { kind: 'cell', path: only.path };
	return picked?.tag === 'img' ? '고른 그림이 어느 칸의 것인지 알 수 없습니다. 속성의 그림 칸에 파일을 놓으세요.'
		: '이 슬라이드에는 그림 칸이 여러 개입니다. 바꿀 그림을 먼저 고르세요.';
}

/** 넣을 수 없는 파일이면 그 까닭이다. 끄는 동안에는 형식을 모를 수 있어 놓은 뒤에 다시 본다 */
export function fileProblem(files: readonly { type: string }[], formats: MediaFormats | undefined, dragging = false): string {
	const [file] = files;
	if (!file || files.length > 1) return '그림 파일을 하나씩 넣으세요.';
	if (!formats || (dragging && !file.type) || typesFor('image', formats).includes(file.type)) return '';
	return typesFor('video', formats).includes(file.type) ? '영상은 여기에 넣을 수 없습니다. 속성의 영상 칸에 파일을 놓으세요.' : formatRefusal('image', formats);
}

/**
 * 클립보드의 파일. 표나 글에 그림이 딸려 왔으면 null이다. 엑셀은 복사한 칸을 글, 표, 그림으로 함께 싣는다. 브라우저에서 복사한 그림에는
 * 글이 없고, 파일을 복사하면 글로 그 이름이 온다.
 */
export function pastedFiles(data: { files: Iterable<File>; getData(type: string): string }): File[] | null {
	const files = [...data.files];
	if (!files.length || /<table[\s>]/i.test(data.getData('text/html'))) return null;
	const names = files.map(({ name }) => name.normalize());
	const lines = data.getData('text/plain').split(/[\r\n]+/).map((line) => line.trim().normalize()).filter(Boolean);
	return lines.every((line) => names.includes(line.slice(line.lastIndexOf('/') + 1))) ? files : null;
}

/** 지금 무대가 그림을 받을 수 없는 까닭. 받을 수 있으면 빈 글이다 */
export function closedToPictures(
	{ peek, writable, readOnly }: Pick<EditorView, 'peek' | 'writable' | 'readOnly'>,
	doing: { pinning: boolean; interactive: boolean; playing: boolean; previewing: boolean }
): string {
	if (peek) return '이력을 보고 있어 그림을 넣을 수 없습니다. 지금 덱으로 돌아와 다시 넣으세요.';
	if (readOnly) return '읽기 전용이라 그림을 넣을 수 없습니다.';
	if (!writable) return '저장이 잠겨 그림을 넣을 수 없습니다. 잠시 뒤에 다시 넣으세요.';
	if (doing.pinning) return '요청을 쓰는 동안에는 그림을 넣을 수 없습니다.';
	if (doing.interactive) return '직접 조작을 끝낸 뒤 그림을 넣으세요.';
	if (doing.playing) return '재생을 멈춘 뒤 그림을 넣으세요.';
	return doing.previewing ? '버전 미리보기를 끝낸 뒤 그림을 넣으세요.' : '';
}

type Stage = {
	/** 지금 받을 수 없는 까닭 */
	closed(): string;
	/** 무대에서 고른 요소의 자리 */
	picked(): PlaceJson | null;
	/** 자유 배치에서 고른 상자 */
	box(): number | null;
	/** 새 상자를 고른다 */
	choose(index: number): void;
	/** 구도를 정해 둔 칸이면 자르기 창이 새 그림을 맡는다. 맡지 않으면 null 이고, 넣거나 창을 연 뒤에 끝난다 */
	swap(path: FieldPath, ref: string, asked: Turn): Promise<string | null>;
};

type Waiting = { start: EditorView };

export function createPictureInsert(actions: EditorActions, stage: Stage) {
	const ended = new AbortController();
	let queue = Promise.resolve();
	/** 차례를 기다리는 그림. start는 넣을 칸을 정한 때의 편집이다. 그 뒤에 다른 편집이 있었으면 같은 번호가 다른 칸일 수 있다 */
	const waiting = new Set<Waiting>();

	/** 앞의 그림을 넣어 바뀐 편집은 기다리던 그림의 칸을 옮기지 않으니 그 뒤의 편집에서 이어 간다. */
	async function put(view: EditorView, change: () => string | Promise<string>): Promise<string> {
		const issue = await change();
		const next = actions.current();
		if (!issue) for (const item of waiting) if (sameSelection(item.start, view)) item.start = next;
		return issue;
	}

	/** 넣지 못했으면 까닭을 낸다 */
	async function insert(item: Waiting, file: File, spot: PictureSpot, asked: Turn, at?: Point): Promise<string> {
		if (!sameSelection(item.start, actions.current()) || stage.closed()) return CHANGED;
		const ready = await actions.media(file, ended.signal, 'image');
		const view = actions.current();
		if (!sameSelection(item.start, view) || !view.segment) return CHANGED;
		// 읽는 사이 재생하거나 버전 미리보기를 열었을 수 있다.
		const closed = stage.closed();
		if (closed) return closed;
		if (!ready.ok) return ready.message;
		if (!asked.latest()) return '';
		if (spot.kind === 'cell' && propAt(view.segment.props, spot.path) === ready.ref) return '이미 들어 있는 그림입니다.';
		if (!claim(asked)) return OUTRUN;
		if (spot.kind === 'cell') {
			return put(view, async () => await stage.swap(spot.path, ready.ref, asked) ?? changeProp({ view, actions }, spot.path, ready.ref));
		}
		const { boxes } = view.segment.props;
		if (!Array.isArray(boxes)) return CHANGED;
		const box = newBox(boxes, stage.box() ?? -1, sceneSpace(view.deck.canvas, view.segment), { kind: 'image', src: ready.ref }, at);
		const issue = await put(view, () => changeProp({ view, actions }, ['boxes'], [...boxes, box], false, { insert: boxes.length }));
		if (!issue) stage.choose(boxes.length);
		return issue;
	}

	return {
		/** 넣을 수 없으면 까닭을 알린다. point는 놓은 자리(장면의 px)이고, 붙여넣었으면 없다 */
		put(files: readonly File[], point?: Point) {
			const start = actions.current();
			const spot = pictureSpot(start, stage.picked());
			const problem = stage.closed() || fileProblem(files, actions.formats) || (typeof spot === 'string' ? spot : '');
			const [file] = files;
			if (problem || typeof spot === 'string' || !file) {
				actions.notify(problem);
				return;
			}
			const item = { start };
			const at = spot.kind === 'cell' ? pointerOf(spot.path) : null;
			const asked = takeTurn(at !== null && cropAt(start, at) ? at : null);
			waiting.add(item);
			queue = queue.then(async () => {
				const issue = await insert(item, file, spot, asked, point);
				waiting.delete(item);
				if (issue && !ended.signal.aborted) actions.notify(issue);
			});
		},
		dispose: () => ended.abort()
	};
}
