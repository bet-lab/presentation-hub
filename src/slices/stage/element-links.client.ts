import type { DeckPlayer } from './deck-player.client.ts';
import { linkedElements } from './element-place.client.ts';
import type { ObjectStage } from './object.client.ts';
import { readScreen } from './overlay-find.client.ts';
import type { JsonValue } from './ports.ts';

type Decks = Pick<DeckPlayer, 'position' | 'slide' | 'arrival' | 'seek'>;
const OFF = '이번 발표에 연결된 슬라이드가 없어 링크가 꺼져 있습니다.';

function destination(to: JsonValue | undefined, decks: Decks) {
	if (!to || typeof to !== 'object') return null;
	if ('segment' in to && typeof to.segment === 'string') {
		const page = decks.slide(to.segment);
		const at = page === null ? null : decks.arrival(page);
		return at === null ? null : { at, label: page + '번 슬라이드로 이동' };
	}
	if ('url' in to && typeof to.url === 'string') {
		const url = URL.parse(to.url);
		if (url && ['http:', 'https:'].includes(url.protocol)) {
			const href = url.href;
			url.username = url.password = '';
			const short = url.href.length > 80 ? url.href.slice(0, 79) + '…' : url.href;
			return { url: href, label: short + ' (새 탭)' };
		}
	}
	return null;
}

/** 발표의 정지 화면에서만 장면 요소에 직접 건다. 요소를 감싸면 장면의 배치와 자식 차례가 바뀐다. */
export function elementLinks(root: HTMLElement, decks: Decks, blocked: () => boolean) {
	const doc = root.ownerDocument;
	const undo: (() => void)[] = [];
	const targets = new Map<Element, () => void>();
	let back: { from: number; to: number } | null = null;
	let notice: HTMLElement | undefined;
	let timer: number | undefined;
	const dismiss = () => {
		doc.defaultView?.clearTimeout(timer);
		notice?.remove();
		notice = undefined;
	};
	const clear = () => {
		dismiss();
		targets.clear();
		for (const restore of undo.splice(0)) restore();
	};
	const arrive = (at: number, stage?: ObjectStage | null) => {
		clear();
		if (back?.to !== at) back = null;
		if (!stage?.links?.length) return;
		const { target, overlay } = stage.segment.placed.frame;
		if (!overlay.props) return;
		for (const { element: node, to: raw } of linkedElements(stage.links, overlay.props, readScreen(target))) {
			const to = destination(raw, decks);
			if (!(node instanceof HTMLElement || node instanceof SVGElement) ||
				node.closest('a, button, input, textarea, select, [contenteditable], [role="link"], [role="button"]') ||
				!node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue;
			const saved = ['tabindex', 'role', 'title', 'aria-disabled', 'aria-description', 'data-ph-link'].map(name =>
				({ name, value: node.getAttribute(name) }));
			node.setAttribute('role', 'link');
			node.tabIndex = 0;
			node.setAttribute('data-ph-link', '');
			node.setAttribute('title', to?.label ?? OFF);
			node.setAttribute('aria-description', to?.label ?? OFF);
			if (!to) node.setAttribute('aria-disabled', 'true');
			const follow = (event?: Event) => {
				if (event instanceof KeyboardEvent && !['Enter', 'NumpadEnter', 'Space'].includes(event.code)) return;
				if (blocked() || event?.defaultPrevented || (event?.target instanceof Element && event.target.closest('a, button, input, textarea, select'))) return;
				event?.preventDefault();
				event?.stopPropagation();
				if ((event instanceof KeyboardEvent && event.repeat) || decks.position()?.seen !== at) return;
				const stageRoot = stage.segment.placed.frame.stage;
				stageRoot.tabIndex = -1;
				stageRoot.focus({ preventScroll: true });
				stageRoot.removeAttribute('tabindex');
				if (!to) {
					if (!notice) {
						notice = doc.createElement('div');
						notice.className = 'ph-missing-notice';
						notice.setAttribute('role', 'status');
						notice.textContent = OFF;
						root.append(notice);
						timer = doc.defaultView?.setTimeout(dismiss, 3000);
					}
					return;
				}
				if ('url' in to) doc.defaultView?.open(to.url, '_blank', 'noopener,noreferrer');
				else if (at !== to.at) {
					back = { from: at, to: to.at };
					decks.seek(to.at);
				}
			};
			targets.set(node, follow);
			node.addEventListener('click', follow);
			node.addEventListener('keydown', follow);
			undo.push(() => {
				node.removeEventListener('click', follow);
				node.removeEventListener('keydown', follow);
				for (const { name, value } of saved) {
					if (value === null) node.removeAttribute(name);
					else node.setAttribute(name, value);
				}
			});
		}
	};
	return {
		clear, arrive, blocked,
		/** 직접 누른 요소는 브라우저가 받는다. 작은 링크의 바깥쪽만 화면 좌표로 44px까지 넓힌다. */
		near(x: number, y: number) {
			if (blocked()) return false;
			let nearest: (() => void) | undefined;
			let distance = Infinity;
			for (const [node, follow] of targets) {
				const box = node.getBoundingClientRect();
				const dx = Math.abs(x - box.left - box.width / 2);
				const dy = Math.abs(y - box.top - box.height / 2);
				if (dx <= box.width / 2 && dy <= box.height / 2) continue;
				if (dx > Math.max(22, box.width / 2) || dy > Math.max(22, box.height / 2)) continue;
				const gap = Math.hypot(Math.max(dx - box.width / 2, 0), Math.max(dy - box.height / 2, 0));
				if (gap < distance) { distance = gap; nearest = follow; }
			}
			nearest?.();
			return !!nearest;
		},
		/** 링크 도착 직후 두 창의 이전 입력 한 번만 원래 멈춤으로 보낸다. */
		previous() {
			if (!back || decks.position()?.at !== back.to) return false;
			const { from } = back;
			back = null;
			decks.seek(from);
			return true;
		}
	};
}
