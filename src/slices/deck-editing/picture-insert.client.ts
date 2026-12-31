/** 붙여넣거나 무대에 놓은 그림 파일을 넣을 곳을 정하고 넣는다. 읽고 확인해 넣는 일은 속성의 매체 칸과 같은 차례(picture-turns)가 맡는다. */
import type { EditorActions, EditorView } from './editor.client.ts';
import type { PlaceJson } from './element-tool.wire.ts';
import { newBox, sceneSpace, type Point } from './free-layout.client.ts';
import { changeProp, type FieldPath } from './inspector.client.ts';
import { formatRefusal, typesFor } from './media-kinds.client.ts';
import { pointerOf } from './overlay.values.ts';
import { cellsOf, cropAt } from './picture-cells.client.ts';
import type { PictureTurns } from './picture-turns.client.ts';
import type { MediaFormats } from './ports.ts';

/** 그림이 들어갈 곳. 자유 배치에서는 새 상자를 만든다 */
export type PictureSpot = { kind: 'box' } | { kind: 'cell'; path: FieldPath };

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
};

export function createPictureInsert(actions: EditorActions, stage: Stage, turns: Pick<PictureTurns, 'take'>) {
	/** 넣지 못했으면 까닭을 낸다 */
	function addBox(ref: string, view: EditorView, at?: Point): string {
		const boxes = view.segment?.props.boxes;
		if (!view.segment || !Array.isArray(boxes)) return '이 슬라이드에는 그림을 넣을 칸이 없습니다.';
		const box = newBox(boxes, stage.box() ?? -1, sceneSpace(view.deck.canvas, view.segment), { kind: 'image', src: ref }, at);
		const issue = changeProp({ view, actions }, ['boxes'], [...boxes, box], false, { insert: boxes.length });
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
			const cell = spot.kind === 'cell' ? spot.path : undefined;
			turns.take({
				// 구도가 있는 칸은 나중 그림만 남긴다. 나머지는 넣은 차례대로 들어간다
				path: cell, spot: 'boxes', replaces: !!cell && !!cropAt(start, pointerOf(cell)), source: { file, kind: 'image' }, start,
				place: (ref, view) => addBox(ref, view, point), tell: actions.notify
			});
		}
	};
}
