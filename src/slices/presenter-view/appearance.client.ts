import type { Memory } from './memory.client.ts';
import { element } from './parts.client.ts';

const modes = new Map([['light', '밝게'], ['dark', '어둡게'], ['system', '기기 설정']]);

function preference(doc: Document, id: string) {
	const label = element(doc, 'label', 'desk-pref');
	const select = element(doc, 'select', '');
	select.id = id;
	select.setAttribute('aria-label', '발표자 창 밝기');
	for (const [value, name] of modes) {
		const option = element(doc, 'option', '', name);
		option.value = value;
		select.append(option);
	}
	// 선택기에서 위·아래 키로 밝기를 고를 때 덱이 넘어가지 않도록 한다.
	select.addEventListener('keydown', (event) => {
		if (['ArrowUp', 'ArrowDown', 'Home', 'End', 'Escape'].includes(event.code)) event.stopPropagation();
	});
	label.title = '발표자 창의 밝기만 변경';
	label.append(select);
	return { label, select };
}

function reflect(select: HTMLSelectElement, value: string) {
	select.value = value;
	if (select.parentElement) select.parentElement.dataset.mode = value;
}

/** 검토 창은 열 때마다 새로 만든다. 저장과 기기 설정은 발표자 창에서만 처리한다. */
export function reviewAppearance(doc: Document): HTMLElement | null {
	const desk = doc.querySelector<HTMLSelectElement>('#desk-mode');
	if (!desk) return null;
	const { label, select } = preference(doc, 'review-mode');
	reflect(select, desk.value);
	select.addEventListener('change', () => {
		desk.value = select.value;
		desk.dispatchEvent(new Event('change'));
	});
	return label;
}

export function mountAppearance(doc: Document, memory: Memory) {
	const root = doc.documentElement;
	const { label, select } = preference(doc, 'desk-mode');
	const device = doc.defaultView?.matchMedia?.('(prefers-color-scheme: dark)');
	const saved = memory.get('appearance') ?? '';
	select.value = modes.has(saved) ? saved : 'light';
	const paint = () => {
		const dark = select.value === 'system' ? !!device?.matches : select.value === 'dark';
		root.dataset.desk = dark ? 'dark' : 'light';
		root.classList.toggle('dark', dark);
		root.style.colorScheme = root.dataset.desk;
		reflect(select, select.value);
		const mirror = doc.querySelector<HTMLSelectElement>('#review-mode');
		if (mirror) reflect(mirror, select.value);
	};
	const change = () => {
		paint();
		memory.set('appearance', select.value);
	};
	select.addEventListener('change', change);
	device?.addEventListener('change', paint);
	paint();
	return {
		label,
		stop() {
			device?.removeEventListener('change', paint);
			select.removeEventListener('change', change);
			delete root.dataset.desk;
			root.classList.remove('dark');
			root.style.removeProperty('color-scheme');
		}
	};
}
