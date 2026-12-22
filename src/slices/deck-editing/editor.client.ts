// 편집기 안의 부품은 저장과 플레이어를 직접 움직이지 않고 아래 동작을 호출한다.
import type { DeckIssueJson } from './deck.wire.ts';
import type { EditJson } from './edit.client.ts';
import type { DeckJson, JsonObject, SegmentJson } from './format.wire.ts';
import type { PreviewGenerationJson, PreviewState, PreviewTargetJson } from './preview.client.ts';

export type EditorPosition = { segment: string; beat: number };
export type EditorCommand = 'insert' | 'undo' | 'redo' | 'save' | 'addBeat';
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
	ondirty?(dirty: boolean): void;
};

export type EditorView = {
	deck: DeckJson;
	segment: SegmentJson | null;
	target: PreviewTargetJson | null;
	generation: PreviewGenerationJson;
	previews: Record<string, JsonObject>;
	workspace?: string;
	asset?: string;
	writable: boolean;
	warnings: DeckIssueJson[];
	preview: PreviewState | null;
	revision: number;
	library: number;
	savedTag: string | null;
};

export type EditorActions = {
	select(target: PreviewTargetJson, focus?: boolean): void;
	commit(op: EditJson, target?: PreviewTargetJson, focus?: boolean): boolean;
	preview(op: EditJson | null, target?: PreviewTargetJson): boolean;
	cancel(): void;
	current(): EditorView;
	freshId(): string;
	media(file: File, signal?: AbortSignal): Promise<{ ok: true; ref: string } | { ok: false; message: string }>;
	notify(message: string): void;
};

export type EditorPart = { view: EditorView; actions: EditorActions };
