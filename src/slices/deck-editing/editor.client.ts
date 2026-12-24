// 편집기 안의 부품은 저장과 플레이어를 직접 움직이지 않고 아래 동작을 호출한다.
import type { DeckIssueJson } from './deck.wire.ts';
import type { EditJson } from './edit.client.ts';
import type { DeckJson, JsonObject, SegmentJson } from './format.wire.ts';
import type { MissingValueJson, PreviewGenerationJson, PreviewState, PreviewTargetJson } from './preview.client.ts';

export type EditorPosition = { segment: string; beat: number };
export type EditorCommand = 'insert' | 'undo' | 'redo' | 'save' | 'addBeat';
/** 보이는 그림만 줄을 세워 받게 한다. 돌려준 함수를 불러야 다음 그림이 자리를 얻는다. 라우트가 장면 목록의 것을 건넨다. */
export type WatchPicture = (image: HTMLImageElement, src: string) => () => void;
export type EditorProps = {
	id: string;
	workspace?: string;
	asset?: string;
	generation: PreviewGenerationJson;
	previews: Record<string, JsonObject>;
	position: EditorPosition | null;
	onposition(position: EditorPosition | null): void;
	decks: number;
	reconnected: number;
	library: number;
	command?: { name: EditorCommand; serial: number } | null;
	watchPicture: WatchPicture;
	ondirty?(dirty: boolean): void;
};

export type EditorView = {
	deck: DeckJson;
	segment: SegmentJson | null;
	/** 함께 고른 구간의 id. 덱 차례이고, 지금 구간이 있으면 늘 그것을 담는다 */
	chosen: string[];
	target: PreviewTargetJson | null;
	generation: PreviewGenerationJson;
	previews: Record<string, JsonObject>;
	workspace?: string;
	asset?: string;
	writable: boolean;
	warnings: DeckIssueJson[];
	preview: PreviewState | null;
	/** 덧씌운 값 가운데 지금 그림에서 걸지 못한 것 */
	missing?: readonly MissingValueJson[];
	revision: number;
	library: number;
	savedTag: string | null;
};

export type EditorActions = {
	/** 고른 구간 밖으로 가면 그 하나로 준다. 안에서 옮기면 고른 것을 둔다 */
	select(target: PreviewTargetJson, focus?: boolean): void;
	/** 함께 고를 구간을 바꾼다. 덱에 없는 id는 버리고 지금 구간은 늘 넣는다 */
	choose(ids: readonly string[], target?: PreviewTargetJson, focus?: boolean): void;
	commit(op: EditJson, target?: PreviewTargetJson, focus?: boolean): boolean;
	preview(op: EditJson | null, target?: PreviewTargetJson): boolean;
	cancel(): void;
	current(): EditorView;
	/** 미룬 저장을 바로 보내고 끝나기를 기다린다. 저장하지 못하거나 기다리기를 거두면 false다. */
	saved(signal: AbortSignal): Promise<boolean>;
	freshId(): string;
	media(file: File, signal?: AbortSignal): Promise<{ ok: true; ref: string } | { ok: false; message: string }>;
	notify(message: string): void;
	/** 아직 확정하지 않은 글이 있음을 알린다. 반환값을 부르면 거둔다. */
	draft(): () => void;
	/** 칸이 바깥 변경으로 사라져 저장할 수 없게 된 글을 사람이 옮겨 적을 수 있게 남긴다. */
	lost(label: string, text: string): void;
};

export type EditorPart = { view: EditorView; actions: EditorActions };

/** 자유 배치 무대와 속성의 상자 목록이 함께 고른 상자. 다른 구간에서 고른 것은 쓰지 않는다. */
export type BoxPick = { segment: string; index: number; by: 'stage' | 'list' };
