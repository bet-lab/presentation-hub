import type { SlideRequests } from './boot.model.ts';
import { createControlButton, type ControlButton } from './control-button.client.ts';
import type { DeckPosition } from './deck-player.client.ts';

// 발표 화면에서 보던 슬라이드에 요청을 남긴다. 단추나 R 키가 칸을 여닫고, 남기면 닫힌다. 요청은 편집기의 요청과 같은 파일이 되고, 청중이
// 보던 멈춤점을 가리킨다. 보낼 주소와 덱 id 는 서버가 부트 값에 싣고, 구간 id 와 진행도는 편 덱에서 읽는다.
// 어느 슬라이드인지는 칸을 열 때 정한다. 쓰던 글이 남아 있으면 그 글을 쓰던 슬라이드 그대로다. 덱을 넘긴 뒤 다시 열어도 다른 슬라이드의
// 요청이 되지 않는다.
// 저장은 몇 초 걸린다. 그동안 칸을 닫고 발표를 이어 갈 수 있고, 남기지 못했을 때만 칸이 쓴 글과 까닭을 들고 다시 뜬다.

/** 허브의 요청 화면과 같은 그림(lucide 의 message-square-text) */
const REQUEST = 'M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2zM7 11h10M7 15h6M7 7h8';

/** 결과를 모른 채 다시 보내면 같은 요청이 둘 생길 수 있다 */
const UNCERTAIN = '저장 결과를 확인할 수 없습니다. 다시 남기기 전에 허브의 ‘요청’ 화면을 확인해 주세요.';
/**
 * 보던 슬라이드나 멈춤점이 저장된 덱에 없다. 열어 둔 발표 화면은 덱이 바뀌어도 그대로이고, 저장이 끝나지 않은 덱으로 연 발표(발표 사본)에는
 * 아직 저장되지 않은 것이 있다. 사본은 저장되기 전에 새로고침해도 그대로 열린다
 */
const ABSENT = '저장된 덱에 이 슬라이드나 멈춤점이 없어 남기지 못했습니다. 글을 복사해 두고, 편집기에서 덱이 저장됐는지 확인한 뒤 새로고침해 주세요.';

/** 요청 하나를 남길 자리. leave 는 남겼으면 null, 아니면 화면에 보일 까닭을 돌려준다 */
export type RequestSpot = {
	/** 사람이 읽는 자리의 이름 */
	readonly name: string;
	leave(text: string): Promise<string | null>;
};

/** 허브에 JSON 을 보내고 답을 끝까지 읽는다(JSON 이 아니면 body 는 null). 답을 받지 못하면 거절한다 */
export type PostJson = (path: string, body: string) => Promise<{ status: number; body: unknown }>;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/** 서버가 거절한 까닭을 사람이 읽을 글로. 까닭을 적지 않은 답이면 남기지 못했다고만 적는다 */
function refusal(body: unknown): string {
	const { message, issues } = isRecord(body) ? body : {};
	if (Array.isArray(issues) && issues.some((issue) => isRecord(issue) && issue.rule === 'request-target')) return ABSENT;
	return typeof message === 'string' ? `요청을 남기지 못했습니다. ${message}` : '요청을 남기지 못했습니다.';
}

/** 청중이 보는 슬라이드에 요청을 남길 자리. 연 덱이 없으면 null 이다. 도착 화면을 가리키는 요청에는 멈춤점을 적지 않는다 */
export function slideRequestSpot(o: {
	requests: SlideRequests;
	position: () => Pick<DeckPosition, 'seenSegment' | 'seenBeat' | 'seenId' | 'seenProgress'> | null;
	post: PostJson;
}): RequestSpot | null {
	const seen = o.position();
	if (seen === null) return null;
	const target = { segment: seen.seenId, ...(seen.seenBeat > 0 && { beat: seen.seenProgress }) };
	return {
		name: `${seen.seenSegment + 1}번 슬라이드에 요청`,
		leave: async (text) => {
			try {
				const { status, body } = await o.post(o.requests.url.path, JSON.stringify({ deck: o.requests.deck.text, target, text }));
				if (status === 201) return null;
				return status >= 500 ? UNCERTAIN : refusal(body);
			} catch {
				return UNCERTAIN;
			}
		}
	};
}

export type RequestBox = {
	readonly element: HTMLElement;
	/** 칸을 열고 초점을 준다. 쓰던 글이 있거나 앞서 보낸 것의 답을 기다리는 중이면 그것을 제 슬라이드 그대로 다시 보인다 */
	open(spot: RequestSpot): void;
	/** 쓰던 글을 남긴 채 칸을 숨긴다 */
	hide(): void;
	/** 화면의 단추를 숨겨 두었는지(H 키) 받는다. 숨겨 둔 동안에는 칸이 스스로 뜨지 않고, 그사이 남기지 못한 것은 풀 때 보인다 */
	hold(on: boolean): void;
	close(): void;
};

/**
 * 요청을 적는 칸을 닫힌 채로 만든다. leave 는 자리와 글을 받아 보내고, 남기지 못했으면 까닭을 돌려준다.
 * Esc 로 닫으면 쓰던 글이 남고, 「취소」는 글을 지운다. 남기지 못해 다시 뜬 칸에는 초점이 없으므로 Esc 는 문서에서 듣는다.
 * ⌘Enter(macOS 가 아니면 Ctrl+Enter)로도 남긴다
 */
export function createRequestBox(doc: Document, leave: (spot: RequestSpot, text: string) => Promise<string | null>): RequestBox {
	const box = doc.createElement('form');
	box.className = 'ph-request';
	box.hidden = true;
	const name = doc.createElement('p');
	name.className = 'ph-request-name';
	const field = doc.createElement('textarea');
	field.rows = 3;
	field.placeholder = '바라는 결과를 적습니다';
	field.setAttribute('aria-label', '요청 내용');
	const problem = doc.createElement('p');
	problem.className = 'ph-request-problem';
	problem.setAttribute('role', 'alert');
	const cancel = doc.createElement('button');
	cancel.type = 'button';
	cancel.textContent = '취소';
	const send = doc.createElement('button');
	send.type = 'submit';
	send.className = 'ph-request-send';
	const actions = doc.createElement('div');
	actions.append(cancel, send);
	box.append(name, field, problem, actions);

	let spot: RequestSpot | null = null;
	let sending = false;
	/** 단추를 숨겨 두었다. 칸이 스스로 뜨지 않는다 */
	let held = false;
	/** 숨겨 둔 동안 남기지 못했고, 그 까닭을 아직 보이지 않았다 */
	let unseen = false;
	/** 보내는 동안에는 글을 고치거나 다시 보내지 못한다 */
	const wait = (on: boolean): void => {
		sending = on;
		field.readOnly = on;
		cancel.disabled = on;
		send.disabled = on;
		send.textContent = on ? '남기는 중' : '남기기';
	};
	const hide = (): void => {
		// 숨은 칸에 초점이 남으면 다음 키가 덱을 넘기지 않는다
		if (doc.activeElement instanceof HTMLElement && box.contains(doc.activeElement)) doc.activeElement.blur();
		box.hidden = true;
	};
	const submit = async (): Promise<void> => {
		const text = field.value.trim();
		if (spot === null || text === '' || sending) return;
		// 못 누르게 된 단추는 초점을 잃는다. 기다리는 동안에도 Esc 를 들으려면 초점이 칸 안에 있어야 한다
		if (box.contains(doc.activeElement)) field.focus({ preventScroll: true });
		wait(true);
		problem.textContent = '';
		const failure = await leave(spot, text);
		wait(false);
		if (failure === null) {
			field.value = '';
			hide();
		} else {
			// 그사이 칸을 닫고 덱을 넘기고 있을 수 있다. 초점은 옮기지 않는다
			problem.textContent = failure;
			if (held && box.hidden) unseen = true;
			else box.hidden = false;
		}
	};
	const submitted = (event: Event): void => {
		event.preventDefault();
		void submit();
	};
	const cancelled = (): void => {
		field.value = '';
		hide();
	};
	// 한글을 조합하는 중의 Esc 와 Enter 는 입력기의 것이다
	const escaped = (event: KeyboardEvent): void => {
		if (box.hidden || event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
		event.preventDefault();
		hide();
	};
	const entered = (event: KeyboardEvent): void => {
		if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey) || event.isComposing) return;
		event.preventDefault();
		// 누르고 있는 동안 되풀이되는 키까지 받으면, 결과를 모르는 글을 답이 오자마자 다시 보낸다
		if (!event.repeat) void submit();
	};
	box.addEventListener('submit', submitted);
	box.addEventListener('keydown', entered);
	doc.addEventListener('keydown', escaped);
	cancel.addEventListener('click', cancelled);
	wait(false);
	return {
		element: box,
		open: (next) => {
			if (field.value.trim() === '') {
				spot = next;
				name.textContent = next.name;
				problem.textContent = '';
			}
			unseen = false;
			box.hidden = false;
			field.focus({ preventScroll: true });
		},
		hide,
		hold: (on) => {
			held = on;
			if (on) {
				hide();
			} else if (unseen) {
				unseen = false;
				box.hidden = false;
			}
		},
		close: () => {
			box.removeEventListener('submit', submitted);
			box.removeEventListener('keydown', entered);
			doc.removeEventListener('keydown', escaped);
			cancel.removeEventListener('click', cancelled);
			box.remove();
		}
	};
}

/** 요청 남기기 단추를 만든다. 누르면 open 을 부른다 */
export function createRequestButton(doc: Document, open: () => void): ControlButton {
	const button = createControlButton(doc, { className: 'ph-slide-request', key: 'R', press: open });
	button.show('요청 남기기', REQUEST);
	return button;
}
