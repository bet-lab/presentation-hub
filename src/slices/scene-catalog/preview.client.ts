/** 장면 무대 하나의 올리기와 훑기. 갖고 있던 창이 다른 문서를 띄우면 그 창도 더 쓰지 않는다. */
import { progressMessage, readPlayerReply, type LoadMessageJson } from './catalog.wire.ts';

/** 문서가 바뀌거나 무대를 내릴 때 닫아 아직 보내지 않은 프레임과 답을 버린다. */
export type Preview = {
	seek(progress: number): void;
	close(): void;
};

/**
 * 새 문서가 다 읽힌 뒤 한 번 호출한다. 같은 창·문서에서 이번 load 에 대한 답만 받는다.
 * 올리기를 기다리는 동안에는 가장 최근 진행도를 기억하고, 이후에는 프레임당 한 번만 보낸다.
 */
export function startPreview(frame: HTMLIFrameElement, load: LoadMessageJson, report: (progress: number | null, error: string | null) => void): Preview {
	const target = frame.contentWindow;
	const doc = frame.contentDocument;
	const scene = load.scene.id;
	let closed = false;
	let waiting = true;
	let revision = 0;
	let answered = 0;
	let drawn: number | null = null;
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
			target?.postMessage(progressMessage(load.seq, scene, ++revision, sent), location.origin);
		});
	};

	/** 이미 처리한 답이나 새로 보낸 진행도보다 앞선 답은 화면 상태를 바꾸지 않는다. */
	const receive = (event: MessageEvent) => {
		if (event.origin !== location.origin || event.source !== target || !current()) return;
		const reply = readPlayerReply(event.data);
		if (!reply || reply.seq !== load.seq || reply.scene !== scene) return;
		if (reply.type === 'mounted' || reply.type === 'failed') {
			if (!waiting) return;
			waiting = false;
			if (reply.type === 'failed') {
				report(null, reply.message);
				return;
			}
			drawn = sent;
			report(drawn, null);
			schedule();
		} else if (drawn !== null && sent !== null && reply.revision === revision && revision > answered) {
			answered = revision;
			// 이미 다음 프레임의 값이 있으면 앞 답을 표시하지 않는다. 손잡이를 되돌려도 한 번은 다시 보낸다.
			if (wanted !== sent) {
				sent = null;
				return;
			}
			if (reply.type === 'updated') drawn = sent;
			report(drawn, reply.type === 'update-failed' ? reply.message : null);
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
