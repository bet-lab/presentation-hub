import { createControlButton, type ControlButton } from './control-button.client.ts';

// 발표 화면에서 보던 슬라이드에 요청을 남기는 칸. 단추 묶음 위에 뜨고, 남기면 닫힌다. 어느 슬라이드인지는 칸을 열 때 정한다.

/** 허브의 요청 화면과 같은 그림(lucide 의 message-square-text) */
const REQUEST = 'M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2zM7 11h10M7 15h6M7 7h8';
/** 펜(lucide 의 square-pen) */
const PEN = 'M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z';

/** 요청을 남길 자리. name 은 사람이 읽는 이름이고, 실패하면 leave 가 그 까닭을 돌려준다(남겼으면 null) */
export type RequestSpot = { readonly name: string; leave(text: string): Promise<string | null> };

export type RequestBox = { readonly element: HTMLElement; open(spot: RequestSpot): void; close(): void };

/** 요청을 적는 칸을 만든다. 남기면 left 를 부른다 */
export function createRequestBox(doc: Document, left: (spot: RequestSpot) => void): RequestBox {
	const box = doc.createElement('form');
	box.className = 'ph-request';
	box.hidden = true;
	const name = doc.createElement('p');
	name.className = 'ph-request-name';
	const field = doc.createElement('textarea');
	field.rows = 3;
	field.setAttribute('aria-label', '요청 내용');
	field.placeholder = '바라는 결과를 적습니다';
	const problem = doc.createElement('p');
	problem.className = 'ph-request-problem';
	problem.setAttribute('role', 'alert');
	const cancel = doc.createElement('button');
	cancel.type = 'button';
	cancel.textContent = '취소';
	const send = doc.createElement('button');
	send.type = 'submit';
	send.className = 'ph-request-send';
	send.textContent = '남기기';
	const row = doc.createElement('div');
	row.append(cancel, send);
	box.append(name, field, problem, row);
	let spot: RequestSpot | null = null;
	const close = (): void => {
		box.hidden = true;
		spot = null;
		if (box.contains(doc.activeElement) && doc.activeElement instanceof HTMLElement) doc.activeElement.blur();
	};
	const submit = async (): Promise<void> => {
		const at = spot;
		const text = field.value.trim();
		if (at === null || text === '' || send.disabled) return;
		send.disabled = true;
		send.textContent = '남기는 중';
		problem.textContent = '';
		const failure = await at.leave(text);
		send.disabled = false;
		send.textContent = '남기기';
		if (failure !== null) {
			problem.textContent = failure;
			return;
		}
		field.value = '';
		close();
		left(at);
	};
	box.addEventListener('submit', (event) => {
		event.preventDefault();
		void submit();
	});
	cancel.addEventListener('click', close);
	box.addEventListener('keydown', (event) => {
		if (event.isComposing) return;
		if (event.key === 'Escape') {
			event.preventDefault();
			close();
		} else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
			event.preventDefault();
			void submit();
		}
	});
	return {
		element: box,
		open: (next) => {
			spot = next;
			name.textContent = next.name;
			problem.textContent = '';
			box.hidden = false;
			field.focus({ preventScroll: true });
		},
		close
	};
}

export function createRequestButton(doc: Document, press: () => void): ControlButton {
	const button = createControlButton(doc, { className: 'ph-slide-request', key: 'R', press });
	button.show('요청 남기기', REQUEST);
	return button;
}

export function createEditButton(doc: Document, press: () => void): ControlButton {
	const button = createControlButton(doc, { className: 'ph-slide-edit', key: 'E', press });
	button.show('편집 화면에서 열기', PEN);
	return button;
}
