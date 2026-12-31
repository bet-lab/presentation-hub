import { mountAppearance } from './appearance.client.ts';
import type { PresenterDeck } from './boot.model.ts';
import type { Memory } from './memory.client.ts';
import { button, element } from './parts.client.ts';
import type { LoadPicture } from './pictures.client.ts';
import { createReel } from './reel.client.ts';
import type { Link, LinkState, Parts } from './view.client.ts';

/** 가림과 그리지 못한 자리는 명령을 보낸 시점이 아니라 발표 화면의 응답으로 판단한다. */
function audience(link: Link, state: LinkState | null): [string, string] {
	if (link === 'waiting') return ['waiting', '청중 화면 연결 대기'];
	if (link === 'lost') return ['error', '청중 화면 연결 끊김'];
	if (link !== 'linked' || !state) return ['error', '청중 화면 확인 필요'];
	if (state.cover) return ['covered', state.cover === 'black' ? '청중 화면 검게 가림' : '청중 화면 희게 가림'];
	if (state.unseen) return state.unseen.failed ? ['error', '청중 화면 확인 필요'] : ['waiting', '청중 화면 불러오는 중'];
	if (state.mediaUnread) return ['error', '청중 화면 확인 필요'];
	return ['live', '청중 화면 표시 중'];
}

/** 폭이 달라져도 미리보기 문서, 편집 중인 노트, 요청 패널은 옮기지 않는다. */
export function mountDesktop(parts: Parts, deck: PresenterDeck, memory: Memory, load: LoadPicture | undefined, drawing?: HTMLElement) {
	const { main, layout, steps, prev, next, place, notesBox, nowLabel, nextLabel, timer, nowHead, zoom } = parts;
	const doc = main.ownerDocument;
	// 크기와 노출 영역을 관찰할 수 없으면 항상 원래 자리 띠를 쓴다.
	const win = doc.defaultView;
	const size = win && 'ResizeObserver' in win && 'IntersectionObserver' in win
		? win.matchMedia?.('(min-width: 1000px) and (min-height: 590px)') : null;
	const appearance = mountAppearance(doc, memory);
	const rig = element(doc, 'div', 'desk-tools');
	const controls = element(doc, 'div', 'desk-transport');
	const reel = createReel(layout.work, deck, parts.stops, size ? load : undefined);
	main.toggleAttribute('data-reel', reel.available);
	const sizes = notesBox.querySelector('.ph-presenter-notes-size');
	const label = notesBox.querySelector('#ph-presenter-notes-label');
	const body = notesBox.querySelector<HTMLElement>('.ph-presenter-notes-body');
	const prompt = element(doc, 'div', 'desk-agent');
	prev.title = '이전 장면';
	next.title = '다음 장면';
	const focus = button(doc, 'desk-focus', '');
	const script = (on: boolean) => {
		main.toggleAttribute('data-script', on);
		focus.setAttribute('aria-pressed', String(on));
		focus.title = on ? '슬라이드 목록과 다음 대사 보기' : '대본 넓히기';
		focus.setAttribute('aria-label', focus.title);
	};
	const sync = () => {
		const cue = size?.matches && layout.select.value === 'cue' && layout.work.dataset.split === 'vertical';
		if (!cue && main.hasAttribute('data-script')) script(false);
		reel.show(!!cue && !main.hasAttribute('data-script') && !main.hasAttribute('data-overview'));
		if (label && !notesBox.hasAttribute('data-editing')) label.textContent = size?.matches ? '발표 노트' : '노트';
	};
	script(false);
	focus.addEventListener('click', (event) => {
		const on = !main.hasAttribute('data-script');
		script(on);
		sync();
		if (event.detail > 0) focus.blur();
		if (on && body) {
			if (!body.hasAttribute('tabindex')) body.tabIndex = 0;
			body.focus({ preventScroll: true });
		}
	});
	const escape = (event: KeyboardEvent) => {
		if (event.defaultPrevented || event.repeat || event.isComposing || event.code !== 'Escape' ||
			event.ctrlKey || event.metaKey || event.altKey || !main.hasAttribute('data-script') ||
			main.hasAttribute('data-overview') || doc.querySelector('dialog[open], #nr-panel:not([hidden]), [data-editing]') ||
			(event.target instanceof Element && event.target.closest('textarea, input, select, [contenteditable]'))) return;
		event.preventDefault();
		script(false);
		sync();
		focus.focus({ preventScroll: true });
	};
	const selection = () => {
		const range = doc.getSelection();
		prompt.toggleAttribute('data-picked', !!(range?.toString().trim() && body?.contains(range.anchorNode) && body.contains(range.focusNode)));
	};
	// 쓰기 가능 여부를 확인한 뒤에야 요청 단추가 생긴다.
	const commands = () => {
		const buttons = [...notesBox.querySelectorAll('#nr-open, #nr-inbox, #nr-quick-copy')];
		if (!buttons.length) return;
		for (const control of buttons) control.classList.add('desk-command');
		if (size?.matches && !prompt.parentElement) {
			prompt.append(...buttons);
			notesBox.append(prompt);
		} else if (!size?.matches && prompt.parentElement) {
			sizes?.append(...buttons);
			prompt.remove();
		}
		doc.addEventListener('selectionchange', selection);
	};
	const arrange = () => {
		const wide = !!size?.matches;
		main.toggleAttribute('data-wide', wide);
		const active = doc.activeElement;
		if (wide) {
			rig.append(layout.label, appearance.label);
			sizes?.prepend(focus);
			timer.after(rig);
			controls.append(prev, place, reel.beats, next);
			steps.after(controls);
			// 넓은 창의 현재 화면에는 머리줄이 없다. 청중 화면을 다루는 단추끼리 둔다
			steps.append(zoom.button);
			if (drawing) steps.append(drawing);
		} else {
			if (rig.parentElement) {
				timer.before(layout.label, place);
				steps.prepend(prev, next);
				focus.remove();
				rig.remove();
				controls.remove();
			}
			nowHead.append(zoom.button);
			if (drawing) nowHead.append(drawing);
			timer.after(appearance.label);
		}
		commands();
		if (active instanceof HTMLElement && main.contains(active) && active !== doc.activeElement) active.focus({ preventScroll: true });
		nowLabel.textContent = wide ? '현재 화면' : '지금';
		nextLabel.textContent = wide ? '이어서' : '다음';
		sync();
	};
	const changed = new MutationObserver(sync);
	changed.observe(main, { attributeFilter: ['data-overview'] });
	changed.observe(layout.work, { attributeFilter: ['data-split'] });
	changed.observe(notesBox, { attributeFilter: ['data-editing'] });
	size?.addEventListener('change', arrange);
	layout.select.addEventListener('change', sync);
	doc.addEventListener('keydown', escape);
	arrange();
	return {
		draw(link: Link, state: LinkState | null) {
			const [kind, text] = audience(link, state);
			if (parts.audience.textContent !== text) {
				parts.audience.dataset.state = kind;
				parts.audience.textContent = text;
			}
			reel.draw(state?.at, link === 'linked');
		},
		commands, marked: reel.marked,
		stop() {
			changed.disconnect();
			size?.removeEventListener('change', arrange);
			layout.select.removeEventListener('change', sync);
			doc.removeEventListener('keydown', escape);
			doc.removeEventListener('selectionchange', selection);
			appearance.stop();
			reel.stop();
		}
	};
}
