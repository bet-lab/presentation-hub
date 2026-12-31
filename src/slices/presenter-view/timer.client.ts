// 발표자 보기의 시계 자리: 현재 시각, 목표 시간과 남은 시간, 지난 시간, 다시 재기.
// 지난 시간은 발표 화면이 잰 값이다. 처음 넘기기 전에는 재지 않으므로 0에 서 있고, 그때 단추는 바로 재기 시작하는 단추가 된다.
// 목표 시간은 발표자가 분으로 적고, 이 브라우저가 덱마다 기억한다. 넘기면 남은 시간 대신 넘긴 시간을 적고 색을 바꾼다.
// 숫자만 받는다. 이 칸에 초점이 있을 때의 키는 keys.client.ts 가 가른다(넘기는 키는 칸을 떠나 덱을 넘긴다).
import type { Memory } from './memory.client.ts';
import { button, element } from './parts.client.ts';

export type TimerOptions = {
	/** 목표 시간을 적어 두는 곳과 그 덱의 이름 */
	memory: Memory;
	deck: string;
	/** 현재 시각 */
	wall(): Date;
};

export type Timer = {
	readonly element: HTMLElement;
	readonly reset: HTMLButtonElement;
	/** 지난 시간(ms)을 그린다. waiting 이면 아직 재지 않는다 */
	draw(elapsedMs: number, waiting: boolean): void;
	stop(): void;
};

const pad = (n: number): string => String(n).padStart(2, '0');

/** 경과 시간을 글로. 한 시간이 안 되면 분:초, 넘으면 시:분:초다 */
export function clockText(ms: number): string {
	const total = Math.max(0, Math.floor(ms / 1000));
	const hours = Math.floor(total / 3600);
	const minutes = Math.floor((total % 3600) / 60);
	const seconds = total % 60;
	return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
}

/** 경과 시간을 화면 읽기 프로그램이 읽는 글로 */
const clockLabel = (ms: number): string => {
	const total = Math.max(0, Math.floor(ms / 1000));
	const hours = Math.floor(total / 3600);
	const minutes = Math.floor((total % 3600) / 60);
	const seconds = total % 60;
	return [hours > 0 ? `${hours}시간` : '', minutes > 0 || hours > 0 ? `${minutes}분` : '', `${seconds}초`].filter((part) => part !== '').join(' ');
};

/** 적은 글의 숫자만 세 자리까지 남긴다. 한글 입력 상태로 누른 글자도 걷힌다 */
const digits = (raw: string): string => raw.replace(/\D/g, '').slice(0, 3);
/** 목표 시간(분). 비었거나 0 이면 목표가 없다 */
const minutesOf = (raw: string): number | null => {
	const minutes = Number(digits(raw));
	return minutes > 0 ? minutes : null;
};

const RESET_LABEL = { waiting: '재기 시작', running: '다시 재기' };

export function createTimer(doc: Document, o: TimerOptions): Timer {
	const box = element(doc, 'div', 'ph-presenter-timer');
	const now = element(doc, 'p', 'ph-presenter-time');
	const wall = element(doc, 'time', 'ph-presenter-wall');
	now.append(element(doc, 'span', 'ph-presenter-timer-label', '현재 시각'), ' ', wall);

	const goalBox = element(doc, 'div', 'ph-presenter-goal');
	const line = element(doc, 'label', 'ph-presenter-timer-label', '목표 ');
	const field = element(doc, 'input', 'ph-presenter-goal-field');
	field.type = 'text';
	field.inputMode = 'numeric';
	field.autocomplete = 'off';
	field.maxLength = 3;
	field.placeholder = '–';
	field.setAttribute('aria-label', '목표 시간(분)');
	line.append(field, ' 분');
	const left = element(doc, 'p', 'ph-presenter-left');
	goalBox.append(line, left);

	const elapsedBox = element(doc, 'p', 'ph-presenter-elapsed');
	const clock = element(doc, 'time', 'ph-presenter-clock', clockText(0));
	clock.setAttribute('role', 'timer');
	clock.setAttribute('aria-label', '지난 시간 0초');
	elapsedBox.append(element(doc, 'span', 'ph-presenter-timer-label', '발표'), ' ', clock);
	const reset = button(doc, 'ph-presenter-reset', RESET_LABEL.running);
	reset.dataset.tip = RESET_LABEL.running;
	box.append(now, goalBox, elapsedBox, reset);

	const name = `goal:${o.deck}`;
	let goal = minutesOf(o.memory.get(name) ?? '');
	field.value = goal === null ? '' : String(goal);

	let elapsed = 0;
	let shown = '';

	const drawLeft = (): void => {
		const spare = goal === null ? 0 : goal * 60_000 - Math.floor(elapsed / 1000) * 1000;
		const text = goal === null ? '' : spare >= 0 ? `${clockText(spare)} 남음` : `${clockText(-spare)} 초과`;
		if (left.textContent !== text) left.textContent = text;
		if (goal !== null && spare < 0) box.dataset.over = '';
		else delete box.dataset.over;
	};

	const drawWall = (): void => {
		const at = o.wall();
		const text = `${pad(at.getHours())}:${pad(at.getMinutes())}`;
		if (wall.textContent !== text) wall.textContent = text;
	};

	const onInput = (): void => {
		const kept = digits(field.value);
		if (field.value !== kept) field.value = kept;
		goal = minutesOf(kept);
		o.memory.set(name, goal === null ? null : String(goal));
		drawLeft();
	};
	field.addEventListener('input', onInput);
	drawWall();
	drawLeft();

	return {
		element: box,
		reset,
		draw: (ms, waiting) => {
			drawWall();
			if (waiting) box.dataset.waiting = '';
			else delete box.dataset.waiting;
			const label = waiting ? RESET_LABEL.waiting : RESET_LABEL.running;
			if (reset.textContent !== label) {
				reset.textContent = label;
				reset.dataset.tip = label;
			}
			elapsed = ms;
			const text = clockText(ms);
			if (text === shown) return;
			shown = text;
			clock.textContent = text;
			clock.dateTime = `PT${Math.floor(ms / 1000)}S`;
			// 초마다 바뀌는 글을 읽게 하지 않는다. 이름은 분이 바뀔 때만 고친다
			if (text.endsWith(':00') || clock.getAttribute('aria-label') === '지난 시간 0초') {
				clock.setAttribute('aria-label', `지난 시간 ${clockLabel(ms)}`);
			}
			drawLeft();
		},
		stop: () => field.removeEventListener('input', onInput)
	};
}
