// 편집기 안의 부품은 저장과 플레이어를 직접 움직이지 않고 아래 동작을 호출한다.
import type { DeckDifference } from './deck-difference.wire.ts';
import type { DeckIssueJson } from './deck.wire.ts';
import type { EditJson } from './edit.client.ts';
import type { DeckJson, JsonObject, SegmentJson } from './format.wire.ts';
import type { DraftCell, DraftText, ResumedDraft } from './kept-drafts.client.ts';
import type { MediaKind } from './media-kinds.client.ts';
import type { MediaFormats } from './ports.ts';
import type { MissingValueJson, PreviewGenerationJson, PreviewState, PreviewTargetJson } from './preview.client.ts';

export type EditorPosition = { segment: string; beat: number };
export type EditorCommand = 'insert' | 'undo' | 'redo' | 'save' | 'addBeat' | 'play' | 'present' | 'presentAll';
export type EditorProps = {
	id: string;
	workspace?: string;
	asset?: string;
	template?: { scene: string | null; taken(): void; cancel(): void };
	/** 다른 화면이 이 덱에 넣으라고 보낸 장면. atEnd 면 덱의 끝에, 아니면 지금 구간 뒤에 넣는다. 넣거나 넣지 못한 까닭을 알리면 taken 을 불러 주소에서 거둔다 */
	arrival?: { scene: string; asset?: string; atEnd: boolean; taken(): void };
	generation: PreviewGenerationJson;
	previews: Record<string, JsonObject>;
	position: EditorPosition | null;
	onposition(position: EditorPosition | null): void;
	/** 무엇이 바뀌었는지 모르거나 다른 덱이 바뀐 알림의 수. 늘면 이 덱을 다시 읽는다 */
	decks: number;
	/** 알림이 마지막으로 전한 이 덱 파일의 태그. 확인한 판과 다르면 다시 읽는다 */
	saved: { tag: string | null } | null;
	reconnected: number;
	library: number;
	command?: { name: EditorCommand; serial: number } | null;
	ondirty?(dirty: boolean): void;
	/** 화면 자료를 서버에서 새로 읽는다. 끝나면 새 generation이 들어와 있다 */
	reread?(): Promise<void>;
};

/** 이력에서 골라 무대와 목록에 보이는 지난 판 */
export type Peek = {
	deck: DeckJson;
	commit: string;
	/** 저장한 때(ms) */
	at: number;
	/** 그 판이 바꾼 것. 읽을 수 없으면 null이다 */
	difference: DeckDifference | null;
	/** 그 뒤에 장면이 바뀌어 뺀 구간의 수 */
	dropped: number;
	/** 이 판 전체로 되돌릴 수 없는 까닭 */
	blocked: string | null;
	/** 이 작업 공간에 등록되지 않은 매체 참조. 확인하지 못했으면 null이다 */
	unregistered: readonly string[] | null;
};

export type EditorView = {
	followDesigns?: boolean;
	/** 지난 판을 보는 동안에는 그 판이다 */
	deck: DeckJson;
	/** 보고 있는 지난 판과 그동안의 지금 덱. 있으면 writable은 거짓이다 */
	peek: (Peek & { now: DeckJson }) | null;
	segment: SegmentJson | null;
	/** 함께 고른 구간의 id. 덱 차례이고, 지금 구간이 있으면 늘 그것을 담는다 */
	chosen: string[];
	target: PreviewTargetJson | null;
	generation: PreviewGenerationJson;
	previews: Record<string, JsonObject>;
	workspace?: string;
	asset?: string;
	writable: boolean;
	/** 화면에 「읽기 전용」이라고 적을 때다. 잠깐 막힌 동안에는 쓸 수 없어도 거짓이다 */
	readOnly: boolean;
	warnings: DeckIssueJson[];
	preview: PreviewState | null;
	/** 덧씌운 값 가운데 지금 그림에서 걸지 못한 것 */
	missing?: readonly MissingValueJson[];
	revision: number;
	/** 사용자가 다른 것을 고르거나 덱을 고칠 때마다 오른다. 허브 밖의 변경, 새로 지은 장면, 저장이 잠긴 것으로는 오르지 않는다 */
	acts: number;
	/** 덱이 이 탭의 편집을 거치지 않고 통째로 바뀔 때마다 오른다. 바깥 판을 받거나 합치거나 지난 판을 되돌린 때다. 목록의 번호에 다른 항목이 와 있을 수 있다 */
	outside?: number;
	library: number;
	savedTag: string | null;
	/** 서버가 그림을 그려 줄 수 있는 덱. 마지막으로 저장을 마친 것이고, 지난 판을 보면 그 판과 커밋이다. 아직 읽지 못했으면 없다 */
	stored?: { deck: DeckJson; at?: string };
};

/** 함께 되돌릴 이동. to는 이동하기 전의 이 덱이다 */
export type UndoMove = { kind: 'undo'; to: DeckJson };
/**
 * 다른 덱과 함께 바꾼 결과. changed와 reset은 되돌리려던 이동이 이력의 마지막 칸이 아니라 보내지 않은 것이다.
 * changed는 그 뒤에 다른 칸이 쌓인 것이고, reset은 바깥 변경이나 새로 지은 장면으로 이력이 비워진 것이다.
 */
export type Transferred = 'done' | 'failed' | 'changed' | 'reset';

export type PasteEdit = Extract<EditJson, { kind: 'setProps' }>;

export type EditorActions = {
	/** 한 칸에 다시 넣을 때는 방금 나눠 넣은 연산을 대신한다. */
	paste?(op: PasteEdit, insteadOf?: PasteEdit): string;
	followDesigns?(enabled: boolean): void;
	/** 고른 구간 밖으로 가면 그 하나로 준다. 안에서 옮기면 고른 것을 둔다 */
	select(target: PreviewTargetJson, focus?: boolean): void;
	/** 함께 고를 구간을 바꾼다. 덱에 없는 id는 버리고 지금 구간은 늘 넣는다 */
	choose(ids: readonly string[], target?: PreviewTargetJson, focus?: boolean): void;
	commit(op: EditJson, target?: PreviewTargetJson, focus?: boolean): boolean;
	/**
	 * 지금 그리는 장면 코드의 커밋을 안 뒤에 한다. 장면을 커밋하기 전에 연 화면은 그 뒤의 커밋을 알림으로 받지 못하므로, 모르면 서버에
	 * 먼저 묻는다. 묻는 동안 이어 누른 것은 누른 차례대로 하고, 묻지 못했으면 하지 않고 알린다
	 */
	withCommit(run: () => void): void;
	/**
	 * 다른 덱과 함께 바꾸는 요청 하나로 이 덱을 고친다. 저장한 판에서만 시작하고, 도는 동안에는 편집할 수 없다.
	 * send가 after를 저장한 새 태그를 주면 change가 이력 한 칸이 된다. 되돌릴 때는 이력의 마지막 칸을 되돌린 덱이 to와 같아야 보내고,
	 * 되돌린 뒤에는 다시 실행할 칸을 남기지 않는다.
	 * null을 주면 이력을 두고 서버의 판을 다시 읽는다. after와 다른 판의 태그를 주면 다음 저장이 그 판을 덮으므로 주지 않는다.
	 */
	transfer(
		change: EditJson | UndoMove, send: (at: { tag: string; before: DeckJson; after: DeckJson }) => Promise<string | null>,
		target?: PreviewTargetJson, focus?: boolean
	): Promise<Transferred>;
	/** 그 연산이 이력에 살아 있는가. 되돌렸거나 이력이 비었으면 거짓이고, 다시 실행하면 참이다 */
	stands(op: EditJson): boolean;
	/** 마지막 편집이 op일 때만 되돌린다. 뒤에 고친 것을 대신 되돌리지 않고, 그때는 false다 */
	takeBack(op: EditJson): boolean;
	/**
	 * 옮긴 구간들이 이 덱에만 남기 전에, 되돌리기와 다시 실행이 그것을 빼는 길을 거둔다. 구간이 빠지는 칸과 그 뒤의 편집은 다시 실행할
	 * 수 없게 하고, 이력의 판에서 돌아온 구간이면 돌아온 칸과 그 앞의 편집을 되돌릴 수 없게 한다. 새로 넣은 구간은 넣기 앞으로 되돌릴
	 * 수 있다
	 */
	forget(ids: readonly string[]): void;
	preview(op: EditJson | null, target?: PreviewTargetJson): boolean;
	cancel(): void;
	current(): EditorView;
	migrate?(deck: DeckJson, ids: string[]): Promise<unknown>;
	/** 미룬 저장을 바로 보내고 끝나기를 기다린다. reread면 저장 뒤 서버 판도 다시 대조한다. 실패하거나 기다리기를 거두면 false다. */
	saved(signal: AbortSignal, recheck?: 'reread'): Promise<boolean>;
	/** 저장을 기다리지 않고 지금 화면의 덱을 발표할 사본으로 서버에 적는다. 저장 상태는 바뀌지 않는다. */
	presentCopy(signal: AbortSignal): Promise<{ ok: true; copy: string } | { ok: false; message: string }>;
	freshId(): string;
	/** 허브가 받는 매체의 형식 */
	formats?: MediaFormats;
	/** kind는 그 파일을 넣을 칸이 받는 매체다. 허브가 받지 않는 형식이면 까닭을 준다 */
	media(file: File, signal?: AbortSignal, kind?: MediaKind): Promise<{ ok: true; ref: string } | { ok: false; message: string }>;
	/** 이 탭에서 골라 아직 저장하지 않은 파일. 저장했거나 이 탭에서 고르지 않았으면 false다 */
	unsent(ref: string): File | false;
	/** 이 탭에서 넣어 서버에 있는지 아직 확인하지 못한 매체. 고른 파일과, 템플릿을 넣으며 따라온 것이다 */
	unstored?(ref: string): boolean;
	/** 지금 저장하지 못하는 까닭. 없으면 null이다 */
	saveProblem?(): SaveProblem | null;
	notify(message: string): void;
	/**
	 * 휴대폰에서 슬라이드 목록만 보고 있어도 보이는 자리에 알린다. notify는 무대 위에 적는다.
	 * 저장하지 못해 멈춘 일이면 problem을 주어 저장 실패 알림에 적는다.
	 */
	tell?(message: string, problem?: SaveProblem): void;
	/** 아직 확정하지 않은 글이 있음을 알린다. 반환값을 부르면 거둔다. */
	draft(): () => void;
	/** 확정하지 않은 글을 이 브라우저에 적어 둔다. null이면 확정했거나 버린 것이라 지운다 */
	keep?(cell: DraftCell, text: DraftText | null): void;
	/** 칸이 바깥 변경으로 사라져 저장할 수 없게 된 글을 사람이 옮겨 적을 수 있게 남긴다. */
	lost(label: string, text: string, cell?: DraftCell): void;
};

/** unknown은 보낸 저장이 서버에 들어갔는지 모르는 것이고, conflict는 다른 곳에서 바뀐 내용과 견주어 사람이 골라야 하는 것이다 */
export type SaveProblem = { kind: 'unknown' } | { kind: 'refused' | 'conflict'; reason: string };

export type EditorPart = {
	view: EditorView; actions: EditorActions;
	/** 닫힌 탭에 남았던 글을 이어서 쓰려고 여는 칸 */
	resuming?: ResumedDraft | null;
};

/** 미룬 저장을 마친 뒤 서버가 가진 판의 태그. 저장하지 못했거나 기다리기를 거뒀으면 null 이다 */
export const savedTag = async (actions: EditorActions, signal: AbortSignal): Promise<string | null> =>
	await actions.saved(signal) ? actions.current().savedTag : null;

/** 자유 배치 무대와 속성의 상자 목록이 함께 고른 상자. index가 속성에 열린 것이고, others는 함께 고른 나머지다. 다른 구간에서 고른 것은 쓰지 않는다. */
export type BoxPick = { segment: string; index: number; others?: readonly number[]; by: 'stage' | 'list' };
