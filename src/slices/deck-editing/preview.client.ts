// 한 편집기와 한 iframe의 연결. 작업 공간·세대·덱을 바꾸기 전에 dispose한다.
import type { DeckJson } from './format.wire.ts';
import type { SceneMetaListJson } from './ports.ts';
import { readPreviewReply, type MissingValueJson, type PreviewLayoutJson, type PreviewMessageJson, type PreviewResultJson, type PreviewTargetJson } from './preview.wire.ts';
import { withoutTakes } from './takes.client.ts';
export { readPreviewReply, type MissingValueJson, type PreviewLayoutJson, type PreviewMessageJson, type PreviewReplyJson, type PreviewResultJson, type PreviewTargetJson } from './preview.wire.ts';

export type PreviewGenerationJson = {
	id: string;
	player: string;
	scenes: Record<string, { js: string; css: string[] }>;
	themes: Record<string, { css: string; fonts: string[] }>;
	sceneMetas: SceneMetaListJson;
	/** 버전이 묶은 옛 장면 가운데 짓지 못한 것과 그 까닭 */
	failedPins?: { name: string; message: string }[];
	/** 이 세대의 장면 코드와 내용이 같은 커밋. 커밋하지 않은 변경이 있으면 null이다 */
	commit?: string | null;
};
export type PreviewState =
	| { pending: true; result: null; error: null }
	| { pending: false; result: null; error: string }
	| { pending: false; result: PreviewResultJson; error: null };

type Selection = { deck: DeckJson; target: PreviewTargetJson };
type Options = {
	frame: HTMLIFrameElement;
	generation: PreviewGenerationJson;
	publish(state: PreviewState): void;
	/** 덧씌운 값 가운데 지금 화면에서 걸지 못한 것이 달라졌다 */
	missed?(missing: readonly MissingValueJson[]): void;
	/** 이 구간들이 쓰지만 아직 저장하지 않은 파일. 열쇠는 매체 참조다 */
	files?(segments: readonly unknown[]): ReadonlyMap<string, Blob>;
	timeoutMs?: number;
};

/** 테두리 없는 iframe의 내용 영역 CSS px를 논리 좌표로 바꾼다. 음수 원점과 소수점은 보존한다. */
export function logicalPoint({ s, ox, oy }: Pick<PreviewLayoutJson, 's' | 'ox' | 'oy'>, u: number, v: number) {
	return { x: (u - ox) / s, y: (v - oy) / s };
}

/** 논리 좌표를 덮개의 내용 영역 CSS px로 옮긴다. DPR은 이미 무대의 여백에 반영됐다. */
export function projectPoint({ s, ox, oy }: PreviewLayoutJson, x: number, y: number) {
	return { x: ox + x * s, y: oy + y * s };
}

// 같은 부모 문서가 iframe을 교체하지 않고 새 작업 공간을 연결해도 순번을 되감지 않는다.
let sequence = 0;

/** show는 취소 기준을 정한다. preview는 그 기준을 유지한다. 둘 다 확정·저장에는 관여하지 않는다. */
export function createDeckPreview({ frame, generation, publish, missed, files, timeoutMs = 20_000 }: Options) {
	const host = frame.ownerDocument.defaultView;
	if (!host) throw new Error('편집기 창이 없다');
	const origin = host.location.origin;
	const { id, scenes, themes, sceneMetas } = generation;
	const player = new URL(generation.player, origin);
	if (player.origin !== origin || !player.pathname.startsWith('/g/' + id + '/')) throw new Error('플레이어 주소가 세대와 맞지 않는다');

	let closed = false;
	let connected = false;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let committed: Selection | null = null;
	let selected: Selection | null = null;
	let loaded: DeckJson | null = null;
	/** 무대가 이 탭의 파일로 그린 그림의 참조 */
	let own: string[] = [];
	let document: string | null = null;
	let page: Document | null = null;
	let seq = 0;
	let load = 0;
	let result: PreviewResultJson | null = null;
	let batch = 0;

	/** 시간 만료나 실패가 난 순번은 늦게 성공해도 받아들이지 않는다. 다음 입력은 새 판 전체를 보낸다. */
	const failed = (error: string): void => {
		clearTimeout(timer);
		seq = 0;
		loaded = null;
		result = null;
		publish({ pending: false, result: null, error });
	};

	/** 응답을 직렬로 기다리지 않는다. 타이머도 마지막으로 보낸 번호에만 건다. */
	const send = (message: PreviewMessageJson): void => {
		clearTimeout(timer);
		seq = message.seq;
		result = null;
		timer = setTimeout(() => {
			if (!closed && seq === message.seq) failed('플레이어가 응답하지 않았습니다. 다시 시도해 주세요.');
		}, timeoutMs);
		try {
			frame.contentWindow?.postMessage(message, origin);
		} catch {
			return failed('화면에 덱을 보내지 못했습니다.');
		}
		publish({ pending: true, result: null, error: null });
	};

	/** 저장하지 않은 파일은 서버에 없으므로 덱과 함께 넘긴다. 파일의 바이트는 옮기지 않는다. */
	const inputOf = (deck: DeckJson) => {
		const drawn = withoutTakes(deck);
		const unsaved = files?.(drawn.segments);
		own = [...unsaved ?? []].flatMap(([ref, file]) => (file.type.startsWith('image/') ? [ref] : []));
		return { deck: drawn, scenes, themes, sceneMetas, ...(unsaved?.size ? { files: Object.fromEntries(unsaved) } : {}) };
	};

	/** 새 문서에는 표식을 먼저 묻는다. 아직 읽는 중이면 load가 새 순번으로 다시 묻는다. */
	const draw = (): void => {
		if (closed || !selected) return;
		const next = ++sequence;
		if (!document || page !== frame.contentDocument) {
			if (connected && page !== frame.contentDocument) selected = committed;
			document = null;
			loaded = null;
			page = frame.contentDocument;
			batch = 0;
			send({ type: 'preview-connect', generation: id, seq: next });
			return;
		}
		const { deck, target } = selected;
		// 편집 이력의 덱은 불변이다. 같은 판에서 눈금만 바뀌면 전체 덱을 다시 보내지 않는다.
		const input = loaded === deck ? undefined : inputOf(deck);
		if (input) {
			loaded = deck;
			load = next;
		}
		send({ type: 'preview', generation: id, document, seq: next, load, target, ...(input ? { input } : {}) });
	};

	/** 리로드와 배치 변경은 임시 조작을 중단한다. 다시 그릴 대상은 마지막으로 확정한 덱과 선택이다. */
	const cancel = (): void => {
		selected = committed;
		draw();
	};
	const onLoad = (): void => {
		if (page === frame.contentDocument && document) return;
		document = null;
		if (connected) selected = committed;
		draw();
	};

	/** 현재 창·문서·세대·덱·그림이 맞는 답 하나와 그 뒤의 더 새 배치만 반영한다. */
	const onMessage = (event: MessageEvent<unknown>): void => {
		if (closed || event.origin !== origin || !event.source || event.source !== frame.contentWindow ||
			!page || page !== frame.contentDocument || !selected || !seq) return;
		const reply = readPreviewReply(event.data);
		if (!reply || reply.generation !== id) return;
		// 무대는 걸지 못한 값이 달라질 때만 알린다. 그사이 새 그림을 청했어도 같은 문서의 마지막 답이 지금 상태다
		if (reply.type === 'values-missing') {
			if (reply.document === document) missed?.(reply.missing);
			return;
		}
		if (reply.seq !== seq) return;
		if (reply.type === 'preview-ready') {
			if (!document && page.URL === player.href) {
				connected = true;
				document = reply.document;
				missed?.([]);
				draw();
			}
			return;
		}
		if (reply.document !== document || reply.load !== load) return;
		if (reply.type === 'preview-layout') {
			if (reply.layout.batch <= batch) return;
			batch = reply.layout.batch;
			if (selected !== committed) return cancel();
			if (result) {
				result = { ...result, layout: reply.layout };
				publish({ pending: false, result, error: null });
			}
			return;
		}
		if (result) return;
		if (reply.type === 'preview-failed') return failed(reply.message);
		if (reply.segment !== selected.target.segment || reply.layout.batch < batch) return;
		if ('progress' in selected.target && selected.target.progress !== reply.progress) return;
		// 크기를 바꾼 직후 새 그림을 요청하면 이전 순번에 붙어 온 배치 알림을 놓칠 수 있다.
		if (batch && reply.layout.batch > batch && selected !== committed) return cancel();
		clearTimeout(timer);
		batch = reply.layout.batch;
		result = reply;
		publish({ pending: false, result, error: null });
	};

	host.addEventListener('message', onMessage);
	frame.addEventListener('load', onLoad);
	return {
		show(deck: DeckJson, target: PreviewTargetJson) {
			committed = selected = { deck, target };
			draw();
		},
		preview(deck: DeckJson, target: PreviewTargetJson) {
			if (!committed) return;
			selected = { deck, target };
			draw();
		},
		cancel,
		/**
		 * 넘긴 파일이 서버에 저장됐다. 보이는 그림은 같은 바이트이므로 다시 그려 깜빡이지 않고, 다음에 그릴 때 덱을 새로 보내
		 * 서버의 매체로 바꾼다. 그때 그림이 늦게 뜨지 않게 미리 받아 둔다.
		 */
		stored() {
			loaded = null;
			for (const ref of own) new Image().src = '/media/' + ref.slice('media:'.length);
			own = [];
		},
		retry() {
			if (closed || !selected) return;
			if (!document) frame.src = player.href;
			document = null;
			draw();
		},
		dispose() {
			if (closed) return;
			closed = true;
			clearTimeout(timer);
			host.removeEventListener('message', onMessage);
			frame.removeEventListener('load', onLoad);
			if (document && page === frame.contentDocument) {
				const close: PreviewMessageJson = { type: 'preview-close', generation: id, document, seq: ++sequence };
				frame.contentWindow?.postMessage(close, origin);
			}
			loaded = committed = selected = page = result = null;
		}
	};
}
