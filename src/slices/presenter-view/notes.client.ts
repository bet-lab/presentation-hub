import type { StopNotes } from './boot.model.ts';
import type { Memory } from './memory.client.ts';
import { editNotes } from './notes-editor.client.ts';
import type { NoteWriter } from './notes-store.client.ts';
import { button, element } from './parts.client.ts';

// 발표자 보기의 노트 칸. 멈춤점의 노트를 위에 굵게, 구간의 노트를 그 아래에 그린다.
// 글이 칸을 넘으면 아래 끝을 흐리고 「더 읽기」 단추를 낸다. 단추나 Shift+아래 방향키로 내려 읽는다(방향키만 누르면 덱이 넘어간다).
// 글자 크기는 단추와 +, - 키로 바꾸고 이 브라우저가 기억한다. 칸에 맞춘 크기(presenter.css)에 곱하는 배율이라 창을 키우면 함께 커진다.

export type Notes = {
	readonly element: HTMLElement;
	readonly preview: ReturnType<typeof editNotes>['preview'] | undefined;
	readonly apply: ReturnType<typeof editNotes>['apply'] | undefined;
	readonly watchWrite: ReturnType<typeof editNotes>['watchWrite'] | undefined;
	read(stop: StopNotes | undefined): StopNotes | undefined;
	linked(value: boolean): void;
	/** 그 자리의 노트를 그린다. 노트가 있으면 true 다 */
	draw(stop: StopNotes | undefined): boolean;
	/** 한 번에 읽을 만큼 내리거나(1) 올린다(-1) */
	scroll(way: 1 | -1): void;
	/** 글자를 한 단계 키우거나(1) 줄인다(-1) */
	resize(way: 1 | -1): void;
	stop(): void;
};

const SCALES = [0.7, 0.85, 1, 1.2, 1.4, 1.7, 2];
const NORMAL = SCALES.indexOf(1);
const SIZE = 'notes-size';
/** 한 번에 내리는 높이(칸의 높이에 견준 몫). 앞에서 보이던 마지막 줄이 위에 남는다 */
const PAGE = 0.75;
/** 이만큼은 남아도 다 읽은 것이다(px). 배율이 소수면 끝까지 내려도 1px 안팎이 남는다 */
const SLACK = 4;

/** 노트 글을 문단으로. 빈 줄이 문단을 가르고, 문단 안의 줄바꿈은 그대로 둔다 */
const paragraphs = (doc: Document, text: string, className: string): HTMLParagraphElement[] =>
	text
		.split(/\n\s*\n/)
		.map((part) => part.trim())
		.filter((part) => part !== '')
		.map((part) => element(doc, 'p', className, part));

/** 화면 크기에 맞는 글자 크기를 고른다. 숫자, 기호, 결합 부호는 셈에서 뺀다. */
function mostlyLatinLetters(text: string): boolean {
	const letter = /\p{Letter}/u;
	const latinScript = /\p{Script=Latin}/u;
	let latin = 0;
	let other = 0;
	for (const character of text) {
		if (!letter.test(character)) continue;
		if (latinScript.test(character)) latin++;
		else other++;
	}
	return latin > other;
}

/** 쓰기 가능한 문서에서만 직접 편집과 외부에서 확인한 노트 변경을 같은 표시 상태에 연결한다. */
export function createNotes(doc: Document, memory: Memory, writer?: NoteWriter, updated = (): void => {}): Notes {
	const box = element(doc, 'section', 'ph-presenter-notes');
	box.setAttribute('aria-labelledby', 'ph-presenter-notes-label');
	const head = element(doc, 'div', 'ph-presenter-head');
	const label = element(doc, 'h2', 'ph-presenter-label', '노트');
	label.id = 'ph-presenter-notes-label';
	const sizes = element(doc, 'div', 'ph-presenter-notes-size');
	// 이름에 보이는 글자를 담는다. 음성으로 단추를 고르는 사람은 보이는 글자를 말한다
	const smaller = button(doc, '', '가−');
	smaller.setAttribute('aria-label', '가− 노트 글자 작게');
	smaller.setAttribute('aria-keyshortcuts', '-');
	smaller.dataset.tip = '노트 글자 작게 (−)';
	const larger = button(doc, '', '가+');
	larger.setAttribute('aria-label', '가+ 노트 글자 크게');
	larger.setAttribute('aria-keyshortcuts', '+');
	larger.dataset.tip = '노트 글자 크게 (+)';
	sizes.append(smaller, larger);
	head.append(label, sizes);
	const body = element(doc, 'div', 'ph-presenter-notes-body');
	body.setAttribute('role', 'group');
	body.setAttribute('aria-labelledby', label.id);
	const more = button(doc, 'ph-presenter-notes-more', '더 읽기');
	more.setAttribute('aria-keyshortcuts', 'Shift+ArrowDown');
	more.append(element(doc, 'span', 'ph-presenter-notes-key', 'Shift+아래 방향키'));
	more.hidden = true;
	box.append(head, body, more);

	const saved = SCALES.findIndex((scale) => String(scale) === memory.get(SIZE));
	let step = saved < 0 ? NORMAL : saved;

	/** 끝까지 내려도 위로 읽을 수 있다. 더 읽기 단추만 남은 높이에 따라 감춘다. */
	const measure = (): void => {
		const overflow = body.hidden ? 0 : body.scrollHeight - body.clientHeight;
		if (overflow > 0 && !body.hasAttribute('tabindex')) {
			body.tabIndex = 0;
			body.setAttribute('aria-keyshortcuts', 'Shift+ArrowDown Shift+ArrowUp');
			body.setAttribute('aria-description', 'Shift와 아래 또는 위 방향키를 함께 누르면 노트를 내려 읽거나 올려 읽습니다.');
		} else if (overflow <= 0 && body.hasAttribute('tabindex')) {
			body.removeAttribute('tabindex');
			body.removeAttribute('aria-keyshortcuts');
			body.removeAttribute('aria-description');
		}
		const left = overflow - body.scrollTop > SLACK;
		more.hidden = !left;
		if (left) box.dataset.more = '';
		else delete box.dataset.more;
	};
	const apply = (): void => {
		box.style.setProperty('--ph-notes-scale', String(SCALES[step] ?? 1));
		smaller.disabled = step === 0;
		larger.disabled = step === SCALES.length - 1;
		measure();
	};
	const resize = (way: 1 | -1): void => {
		const to = Math.min(SCALES.length - 1, Math.max(0, step + way));
		if (to === step) return;
		step = to;
		memory.set(SIZE, step === NORMAL ? null : String(SCALES[step]));
		apply();
	};
	const scroll = (way: 1 | -1): void => {
		body.scrollTop += way * Math.round(body.clientHeight * PAGE);
		measure();
	};

	/** 마우스나 손가락으로 누른 단추에는 초점을 남기지 않는다. 남기면 이어 누른 스페이스가 덱을 넘기지 않는다 */
	const pressed = (event: MouseEvent, act: () => void): void => {
		if (event.detail > 0 && event.currentTarget instanceof HTMLElement) event.currentTarget.blur();
		act();
	};
	smaller.addEventListener('click', (event) => pressed(event, () => resize(-1)));
	larger.addEventListener('click', (event) => pressed(event, () => resize(1)));
	more.addEventListener('click', (event) => pressed(event, () => scroll(1)));
	body.addEventListener('scroll', measure);
	const view = doc.defaultView;
	const watch = view !== null && 'ResizeObserver' in view ? new view.ResizeObserver(measure) : null;
	watch?.observe(body);
	apply();

	const editor = writer && editNotes({ box, body, label, sizes, resized: measure, updated }, writer);
	const read = (stop: StopNotes | undefined) => editor?.read(stop) ?? stop;
	let shown: string | null = null;
	return {
		element: box, preview: editor?.preview, watchWrite: editor?.watchWrite, apply: editor?.apply,
		read,
		linked: (value) => editor?.linked(value),
		draw: (target) => {
			editor?.draw(target);
			const stop = read(target);
			const beat = stop?.beatNotes?.text ?? null;
			const segment = stop?.notes?.text ?? null;
			// 멈춤점에 제 노트가 없으면 넘겨도 구간의 노트가 그대로다. 같은 글은 다시 그리지 않아 내려 읽던 곳이 남는다
			const text = JSON.stringify([beat, segment]);
			const blocks = [
				...(beat === null ? [] : paragraphs(doc, beat, 'ph-presenter-beat-note')),
				...(segment === null ? [] : paragraphs(doc, segment, 'ph-presenter-note'))
			];
			const some = blocks.length > 0;
			if (text === shown) return some;
			shown = text;
			body.toggleAttribute('data-latin', mostlyLatinLetters((beat ?? '') + (segment ?? '')));
			body.replaceChildren(...(some ? blocks : [element(doc, 'p', 'ph-presenter-no-notes', '이 장면에는 노트가 없습니다')]));
			// 칸은 같은 요소라 앞 노트에서 내려 읽던 만큼이 남는다. 그대로 두면 새 노트의 첫 줄이 가려진다
			body.scrollTop = 0;
			measure();
			return some;
		},
		scroll,
		resize,
		stop: () => {
			watch?.disconnect();
			editor?.stop();
		}
	};
}
