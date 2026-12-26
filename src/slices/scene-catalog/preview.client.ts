/** 장면 무대 하나의 올리기와 훑기. 갖고 있던 창이 다른 문서를 띄우면 그 창도 더 쓰지 않는다. */
import { progressMessage, readPlayerReply, type LoadMessageJson } from './catalog.wire.ts';
import { DEFAULT_THEME } from './preview-look.values.ts';

/** 문서가 바뀌거나 무대를 내릴 때 닫아 아직 보내지 않은 프레임과 답을 버린다. */
export type Preview = {
	seek(progress: number): void;
	close(): void;
};

/**
 * 두 무대에서 함께 확인할 상태. loading 은 장면을 올리는 중, waiting 은 보낸 진행도의 답을 기다리는 중, noticed 는 그렸지만 테마나 글꼴이
 * 대체된 것이고, failed 는 그리지 못했거나 답이 없는 것이다.
 */
export type PreviewStatus = 'loading' | 'waiting' | 'noticed' | 'failed' | 'ready';

/** drawn은 마지막으로 확인한 값이다. 같은 값으로 돌아와도 지금 보낸 순번에 답이 있어야 갱신이 끝난다. */
export type PreviewState = {
	drawn: number | null;
	pending: boolean;
	failure: string | null;
	notice: string | null;
};

/**
 * 새 문서가 다 읽힌 뒤 한 번 호출한다. 같은 창·문서에서 이번 load 에 대한 답만 받는다.
 * 올리기를 기다리는 동안에는 가장 최근 진행도를 기억하고, 이후에는 프레임당 한 번만 보낸다.
 */
export function startPreview(frame: HTMLIFrameElement, load: LoadMessageJson, report: (state: PreviewState) => void): Preview {
	const target = frame.contentWindow;
	const doc = frame.contentDocument;
	const scene = load.scene.id;
	let closed = false;
	let waiting = true;
	let revision = 0;
	let answered = 0;
	let drawn: number | null = null;
	let notice: string | null = null;
	let wanted: number = load.input.progress;
	let sent: number | null = wanted;
	let pending: number | null = null;

	/** WindowProxy 는 탐색 뒤에도 같다. 실제 문서의 동일성까지 확인한다. */
	const current = () => target && frame.contentWindow === target && doc && frame.contentDocument === doc && frame.isConnected;

	/** 답이 오기 전에 다음 입력이 와도 이전 입력을 기다리지 않는다. */
	const schedule = () => {
		if (closed || waiting || drawn === null || pending !== null || wanted === sent) return;
		pending = requestAnimationFrame(() => {
			pending = null;
			if (!current() || wanted === sent) return;
			sent = wanted;
			report({ drawn, pending: true, failure: null, notice });
			target?.postMessage(progressMessage(load.seq, scene, ++revision, sent), location.origin);
		});
	};

	/** 이미 처리한 답이나 새로 보낸 진행도보다 앞선 답은 화면 상태를 바꾸지 않는다. */
	const receive = (event: MessageEvent) => {
		if (event.origin !== location.origin || event.source !== target || !current()) return;
		const reply = readPlayerReply(event.data);
		if (!reply || reply.seq !== load.seq) return;
		// 테마 알림은 장면 이름 없이 이 load의 끝 답 바로 앞에 온다. progress로 테마는 바뀌지 않는다.
		if (reply.type === 'theme-unavailable' || reply.type === 'font-unavailable') {
			if (!waiting || !('theme' in load) || reply.theme !== load.theme.id) return;
			notice = reply.type === 'theme-unavailable'
				? `${load.theme.id === DEFAULT_THEME ? '기본' : '고른'} 테마를 불러오지 못해 테마 없이 표시합니다.`
				: '일부 글꼴을 불러오지 못해 대체 글꼴로 표시합니다.';
			return;
		}
		if (reply.scene !== scene) return;
		if (reply.type === 'mounted' || reply.type === 'failed') {
			if (!waiting) return;
			waiting = false;
			if (reply.type === 'failed') {
				report({ drawn: null, pending: false, failure: reply.message, notice });
				return;
			}
			drawn = sent;
			// 전송 전에는 손잡이가 되돌아올 수도 있다. 실제 보낸 순번만 답을 기다린다.
			report({ drawn, pending: false, failure: null, notice });
			schedule();
		} else if (drawn !== null && sent !== null && reply.revision === revision && revision > answered) {
			answered = revision;
			// 이미 다음 프레임의 값이 있으면 앞 답을 표시하지 않는다. 손잡이를 되돌려도 한 번은 다시 보낸다.
			if (wanted !== sent) {
				sent = null;
				return;
			}
			if (reply.type === 'updated') drawn = sent;
			report({ drawn, pending: false, failure: reply.type === 'update-failed' ? reply.message : null, notice });
		}
	};
	addEventListener('message', receive);
	if (current()) target?.postMessage(load, location.origin);
	return {
		seek(progress) {
			wanted = progress;
			schedule();
		},
		close() {
			closed = true;
			removeEventListener('message', receive);
			if (pending !== null) cancelAnimationFrame(pending);
		}
	};
}
