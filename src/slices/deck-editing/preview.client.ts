// 한 편집기와 한 iframe의 연결. 작업 공간·세대·덱을 바꾸기 전에 dispose한다.
import { previewDeckFor } from './output.client.ts';
import type { DeckJson } from './format.wire.ts';
import type { SceneMetaListJson } from './ports.ts';
import {
	readPreviewReply, type MissingValueJson, type PlayRequestJson, type PreviewLayoutJson, type PreviewMessageJson, type PreviewResultJson, type PreviewTargetJson
} from './preview.wire.ts';
import { withoutTakes } from './takes.client.ts';
export {
	readPreviewReply, type MissingValueJson, type PlayRequestJson, type PreviewLayoutJson, type PreviewMessageJson, type PreviewReplyJson, type PreviewResultJson, type PreviewTargetJson
} from './preview.wire.ts';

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

/** 재생을 듣는 쪽. moved는 그린 프레임마다, done과 cut은 둘 가운데 하나만 한 번 온다 */
export type PlayWatch = {
	moved(place: PreviewTargetJson): void;
	/** 끝까지 보였다. 무대에는 마지막 그림이 그대로 있다 */
	done(place: PreviewTargetJson): void;
	/** 다른 그림을 청했거나 무대가 잇지 못해 그쳤다 */
	cut(): void;
};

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

/**
 * 화면에서 플레이어의 1px이 몇 px인지. 칸의 폭은 소수이고 안쪽 문서의 폭은 정수로 반올림되지만 내용은 늘지 않는다. 그래서 1px이 안 되는 차이는
 * 배율이 아니다. 그것까지 나누면 끈 거리가 화면 너비마다 조금씩 달라진다.
 */
export const frameZoom = (outer: number, inner: number) => Math.abs(outer - inner) < 1 ? 1 : outer / inner;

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
	let editingExcluded: string | undefined;
	let loaded: DeckJson | null = null;
	/** 무대가 이 탭의 파일로 그린 그림의 참조 */
	let own: string[] = [];
	let document: string | null = null;
	let page: Document | null = null;
	let seq = 0;
	let migration: { seq: number; resolve(value: unknown): void } | null = null;
	let load = 0;
	let result: PreviewResultJson | null = null;
	let batch = 0;
	/** 청한 재생. sent가 거짓이면 지금 자리를 다 그린 뒤에 보낸다 */
	let run: { request: PlayRequestJson; watch: PlayWatch; sent: boolean } | null = null;

	const quit = (): void => {
		const cut = run;
		run = null;
		cut?.watch.cut();
	};

	/** 시간 만료나 실패가 난 순번은 늦게 성공해도 받아들이지 않는다. 다음 입력은 새 판 전체를 보낸다. */
	const failed = (error: string): void => {
		clearTimeout(timer);
		seq = 0;
		loaded = null;
		result = null;
		publish({ pending: false, result: null, error });
		quit();
	};

	/** 답을 기다린다. 재생하는 동안에는 프레임마다 다시 잰다. */
	const awaitReply = (asked: number): void => {
		clearTimeout(timer);
		timer = setTimeout(() => {
			if (!closed && seq === asked) failed('플레이어가 응답하지 않았습니다. 다시 시도해 주세요.');
		}, timeoutMs);
	};

	/** 응답을 직렬로 기다리지 않는다. 타이머도 마지막으로 보낸 번호에만 건다. */
	const send = (message: PreviewMessageJson): void => {
		seq = message.seq;
		result = null;
		awaitReply(seq);
		try {
			frame.contentWindow?.postMessage(message, origin);
		} catch {
			return failed('화면에 덱을 보내지 못했습니다.');
		}
		publish({ pending: true, result: null, error: null });
	};

	/** 저장하지 않은 파일은 서버에 없으므로 덱과 함께 넘긴다. 파일의 바이트는 옮기지 않는다. */
	const inputOf = (deck: DeckJson, segment: string) => {
		const drawn = withoutTakes(previewDeckFor(deck, segment));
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
		const editing = deck.segments.find((row) => row.id === target.segment)?.skip ? target.segment : undefined;
		const input = loaded === deck && editing === editingExcluded ? undefined : inputOf(deck, target.segment);
		editingExcluded = editing;
		if (input) {
			migration?.resolve(null);
			loaded = deck;
			load = next;
		}
		send({ type: 'preview', generation: id, document, seq: next, load, target, ...(input ? { input } : {}) });
	};

	/** 지금 그린 덱에서 이어 간다. 덱은 다시 보내지 않는다. */
	const start = (): void => {
		if (!run || run.sent || !document) return;
		run.sent = true;
		send({ type: 'preview-play', generation: id, document, seq: ++sequence, load, ...run.request });
	};

	/** 리로드와 배치 변경은 임시 조작을 중단한다. 다시 그릴 대상은 마지막으로 확정한 덱과 선택이다. */
	const cancel = (): void => {
		quit();
		selected = committed;
		draw();
	};
	const onLoad = (): void => {
		if (page === frame.contentDocument && document) return;
		document = null;
		quit();
		if (connected) selected = committed;
		draw();
	};

	/** 현재 창·문서·세대·덱·그림이 맞는 답 하나와 그 뒤의 더 새 배치만 반영한다. */
	const onMessage = (event: MessageEvent<unknown>): void => {
		if (closed || event.origin !== origin || !event.source || event.source !== frame.contentWindow ||
			!page || page !== frame.contentDocument || !selected) return;
		const data = event.data;
		if (migration && typeof data === 'object' && data && 'type' in data && data.type === 'preview-migrated' &&
			'seq' in data && data.seq === migration.seq && 'document' in data && data.document === document &&
			'load' in data && data.load === load && 'rows' in data) {
			migration.resolve(data.rows);
			return;
		}
		if (!seq) return;
		const reply = readPreviewReply(data);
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
		if (reply.type === 'preview-playing' || reply.type === 'preview-played') {
			if (!run?.sent || reply.place.segment !== run.request.segment) return;
			const { watch } = run;
			if (reply.type === 'preview-playing') {
				awaitReply(seq);
				watch.moved(reply.place);
			} else {
				clearTimeout(timer);
				run = null;
				watch.done(reply.place);
			}
			return;
		}
		if (reply.segment !== selected.target.segment || reply.layout.batch < batch) return;
		if ('progress' in selected.target && selected.target.progress !== reply.progress) return;
		// 크기를 바꾼 직후 새 그림을 요청하면 이전 순번에 붙어 온 배치 알림을 놓칠 수 있다.
		if (batch && reply.layout.batch > batch && selected !== committed) return cancel();
		clearTimeout(timer);
		batch = reply.layout.batch;
		result = reply;
		publish({ pending: false, result, error: null });
		start();
	};

	host.addEventListener('message', onMessage);
	frame.addEventListener('load', onLoad);
	return {
		async migrate(deck: DeckJson, ids: string[]): Promise<unknown> {
			const child = frame.contentWindow;
			if (closed || !child || !document || page !== frame.contentDocument || committed?.deck !== deck) return null;
			// 파일 저장이나 그리기 실패가 덱을 비워도, 그림의 성공 여부와 무관하게 같은 입력으로 옮긴다.
			if (selected !== committed || loaded !== deck) cancel();
			if (loaded !== deck || !seq) return null;
			const requested = load;
			migration?.resolve(null);
			const serial = ++sequence;
			const reply = Promise.withResolvers<unknown>();
			migration = { seq: serial, resolve: reply.resolve };
			const timeout = setTimeout(() => reply.resolve(null), timeoutMs);
			try {
				child.postMessage({ type: 'preview-migrate', document, load, seq: serial, ids }, origin);
				const rows = await reply.promise;
				return !closed && committed?.deck === deck && load === requested && page === frame.contentDocument ? rows : null;
			} finally {
				clearTimeout(timeout);
				if (migration?.seq === serial) migration = null;
			}
		},
		show(deck: DeckJson, target: PreviewTargetJson) {
			quit();
			committed = selected = { deck, target };
			draw();
		},
		/** 확정한 덱에서 재생한다. 아직 그리는 중이면 그 그림이 선 뒤에 시작하고, 다른 그림을 청하면 그친다. */
		play(request: PlayRequestJson, watch: PlayWatch) {
			if (closed || !committed) return;
			quit();
			if (selected !== committed || (!result && !seq)) {
				selected = committed;
				draw();
			}
			run = { request, watch, sent: false };
			if (result) start();
		},
		preview(deck: DeckJson, target: PreviewTargetJson) {
			if (!committed) return;
			quit();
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
			quit();
			if (!document) frame.src = player.href;
			document = null;
			draw();
		},
		dispose() {
			if (closed) return;
			closed = true;
			migration?.resolve(null);
			quit();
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
