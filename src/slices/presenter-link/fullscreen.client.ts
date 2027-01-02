import { EnterFullscreen, ExitFullscreen } from './command.model.ts';
import { parseHash, parseMessage, serializeMessage } from './link.wire.ts';
import { CommandMessage, PresenterRole, StageRole } from './message.model.ts';
import type { LinkWindow } from './opener.client.ts';
import type { PostTarget } from './port-transport.client.ts';
import type { SessionToken } from './session.values.ts';

// 채널로 찾은 동명의 창이나 다른 주소로 이동한 창에 누름을 넘기지 않는다.
function paired(target: unknown, token: SessionToken, role: typeof StageRole | typeof PresenterRole): target is Window {
	try {
		if (!target || typeof target !== 'object' || !('location' in target) || !('postMessage' in target)) return false;
		const url = new URL(String(target.location));
		const parsed = parseHash(url.hash);
		return url.origin === window.location.origin && parsed instanceof role && parsed.token.equals(token);
	} catch {
		return false;
	}
}

function supportsDelegation(win: LinkWindow): boolean {
	if (typeof window === 'undefined' || win !== window || window.location.protocol === 'file:') return false;
	// 지원하지 않는 브라우저는 모르는 옵션을 읽지 않는다. 실제 권한이나 사용자 입력은 쓰지 않는다.
	let read = false;
	const options = { targetOrigin: window.location.origin, get delegate() { read = true; return undefined; } };
	try {
		window.postMessage(null, options);
		return read;
	} catch {
		return false;
	}
}

export function directScreen(win: LinkWindow, current: () => PostTarget | null, session: () => SessionToken) {
	let supported = supportsDelegation(win);
	const target = () => {
		const stage = current();
		return supported && paired(stage, session(), StageRole) && !stage.closed && !stage.document.hidden ? stage : null;
	};
	return {
		target,
		send(message: CommandMessage) {
			const stage = target();
			if (!stage) return false;
			const options = {
				targetOrigin: window.location.origin,
				...(message.command.action instanceof EnterFullscreen && { delegate: 'fullscreen' })
			};
			try {
				stage.postMessage(serializeMessage(message), options);
				return true;
			} catch {
				supported = false;
				return false;
			}
		}
	};
}

/** 위임은 창으로 직접 받아야 한다. 다른 명령과 같은 순번 검사 뒤에만 실행한다. */
export function listenFullscreen(win: LinkWindow, session: () => SessionToken, receive: (message: CommandMessage) => void) {
	if (typeof window === 'undefined' || win !== window) return () => {};
	const listen = (event: MessageEvent<unknown>) => {
		if (event.origin !== window.location.origin || !paired(event.source, session(), PresenterRole)) return;
		if (event.source.opener !== window && window.opener !== event.source) return;
		const message = parseMessage(event.data);
		if (message instanceof CommandMessage &&
			(message.command.action instanceof EnterFullscreen || message.command.action instanceof ExitFullscreen)) receive(message);
	};
	window.addEventListener('message', listen);
	return () => window.removeEventListener('message', listen);
}
