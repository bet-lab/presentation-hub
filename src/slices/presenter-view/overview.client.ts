/**
 * createOverview는 지금·다음·노트를 덮고 시계와 아래 줄을 남긴다. 이음 상태와 복구 단추는 전체 보기 머리 줄로 옮긴다.
 * 덮인 구역은 감추기만 한다. 두 미리보기 문서를 다시 싣지 않으므로 닫으면 바로 지금 자리를 보인다.
 * 고르는 일은 choose가 맡는다. 이어지지 않았으면 칸을 둘러볼 수는 있어도 고르지 못한다.
 * 칸은 처음 열 때 만들어 그대로 쓰고 그림은 한 줄로 받는다. 돌려준 stop으로 그림 요청과 입력을 거둔다.
 * @function createOverview
 */
import type { PresenterDeck, StopNotes } from './boot.model.ts';
import type { OverviewKeys, TileStep } from './keys.client.ts';
import { markedAt } from './marks.client.ts';
import { beatText, button, element, placesBySegment, slideNumber, stopLabel } from './parts.client.ts';
import { createReview, type ReviewOptions } from './review.client.ts';
import { createPictureLine, type LoadPicture } from './pictures.client.ts';

export type Overview = OverviewKeys & {
	updateNotes(): void;
	keepReviewScroll(): (() => void) | undefined;
	/** 지금 자리와 고를 수 있는지를 칸에 적는다 */
	draw(at: number | null, usable: boolean): void;
	stop(): void;
};

/** 전체 보기를 놓을 곳. covered 는 연 동안 감출 것, toggle 은 여는 단추다 */
export type OverviewPlace = {
	readonly root: HTMLElement;
	/** 이 요소 바로 뒤에 놓는다. 칸에서 Shift+Tab을 누르면 머리 줄의 마지막 단추로 간다. */
	readonly before: HTMLElement;
	readonly toggle: HTMLButtonElement;
	/** 고른 뒤 초점을 둘 「다음」 단추 */
	readonly next: HTMLButtonElement;
	readonly covered: readonly HTMLElement[];
	/** 이음 상태와 복구 단추를 전체 보기 머리 줄에 옮긴다. 닫을 때는 null로 제자리에 돌린다. */
	moveConnection(head: HTMLElement | null): void;
};

const ID = 'ph-presenter-overview';

/** 노트의 첫 줄. 멈춤점 노트가 그 자리를 더 잘 가리키므로 먼저 쓴다 */
const firstLine = (stop: StopNotes): string => (stop.beatNotes ?? stop.notes)?.text.trim().split('\n')[0]?.trim() ?? '';

export function createOverview(
	place: OverviewPlace, deck: PresenterDeck, choose: (at: number) => void, load?: LoadPicture,
	read: (stop: StopNotes) => StopNotes | undefined = (stop) => stop, options?: ReviewOptions
): Overview {
	const { root, toggle, next } = place;
	const doc = root.ownerDocument;
	const places = placesBySegment(deck);
	const panel = element(doc, 'section', 'ph-overview');
	panel.id = ID;
	panel.hidden = true;
	panel.setAttribute('aria-labelledby', `${ID}-label`);
	const head = element(doc, 'div', 'ph-overview-head ph-review-head');
	const label = element(doc, 'h2', 'ph-presenter-label', '전체 보기');
	label.id = `${ID}-label`;
	head.append(label);
	const list = element(doc, 'ol', 'ph-overview-list');
	panel.dataset.pictures = load === undefined ? 'none' : 'some';
	const filter = button(doc, 'ph-review-filter', '표시한 장면만');
	filter.setAttribute('aria-pressed', 'false');
	const returnButton = button(doc, 'ph-review-return', '전체 보기 닫기');
	returnButton.hidden = true;
	panel.append(head, list);
	place.before.after(panel);
	toggle.setAttribute('aria-expanded', 'false');
	toggle.setAttribute('aria-controls', ID);

	const tiles: HTMLButtonElement[] = [];
	let current: number | null = null;
	let usable = false;
	/** 탭으로 닿는 칸. 화살표가 옮긴다 */
	let cursor = 0;
	let returnTo: HTMLElement | null = null;
	/** 고른 뒤 「다음」으로 옮기지 못한 초점이 남았는지. 마지막 자리에서 고르면 새 자리의 상태가 와야 「다음」이 켜진다 */
	let owed = false;

	const updateNote = (stop: StopNotes, at: number): void => {
		const tile = tiles[at];
		const caption = tile?.querySelector('.ph-overview-note');
		if (!tile || !caption) return;
		const note = firstLine(read(stop) ?? stop);
		caption.textContent = note;
		// 그림이 노트를 덮은 뒤에도 이름에는 그 자리의 최신 노트를 담는다
		tile.setAttribute('aria-label', [stopLabel(stop, places), note].filter((part) => part !== '').join(', '));
	};

	const buildTile = (stop: StopNotes, at: number): void => {
		const item = element(doc, 'li', 'ph-overview-item');
		if (deck.stops[at + 1]?.segment.equals(stop.segment)) item.dataset.joined = '';
		const tile = button(doc, 'ph-overview-tile', '');
		tile.dataset.at = String(at);
		tile.tabIndex = -1;
		const number = String(slideNumber(stop));
		const box = element(doc, 'span', 'ph-overview-box');
		box.append(element(doc, 'span', 'ph-overview-large', number));
		const caption = element(doc, 'span', 'ph-overview-caption');
		caption.append(
			element(doc, 'span', 'ph-overview-number', number),
			' ',
			element(doc, 'span', 'ph-overview-where', beatText(stop, places))
		);
		tile.append(box, ' ', caption, ' ', element(doc, 'span', 'ph-overview-note'));
		item.append(tile);
		list.append(item);
		tiles.push(tile);
		updateNote(stop, at);
	};

	const mark = (): void => {
		tiles.forEach((tile, at) => {
			if (at === current) tile.setAttribute('aria-current', 'step');
			else tile.removeAttribute('aria-current');
			tile.setAttribute('aria-disabled', String(!usable));
		});
	};

	let markedTiles = new Set<number>();
	let unwatchMarks: (() => void) | undefined;
	/** 전체 보기 목록을 보이는 동안에만 표시를 갱신한다. */
	const watchMarks = (visible: boolean): void => {
		unwatchMarks?.();
		unwatchMarks = undefined;
		const book = options?.book;
		if (!visible || book === undefined) return;
		const refresh = () => {
			const marked = new Set<number>();
			for (const item of book.list()) {
				const at = markedAt(deck, book.scope, item);
				if (at !== null) marked.add(at);
			}
			for (const at of markedTiles) {
				if (marked.has(at)) continue;
				tiles[at]?.removeAttribute('data-marked');
				tiles[at]?.removeAttribute('aria-description');
			}
			for (const at of marked) {
				if (markedTiles.has(at)) continue;
				tiles[at]?.setAttribute('data-marked', '');
				tiles[at]?.setAttribute('aria-description', '표시한 장면');
			}
			markedTiles = marked;
		};
		refresh();
		unwatchMarks = book.subscribe(refresh);
	};

	const missing = new Set<number>();
	let stale = false;
	const line = load === undefined ? null : createPictureLine(deck.stops.length, load, (at, image) => {
		const tile = tiles[at];
		if (tile === undefined) return;
		image.className = 'ph-overview-image';
		tile.querySelector('.ph-overview-box')?.append(image);
		tile.dataset.picture = '';
		review?.show();
	}, (at, reason) => {
		if (reason === 'stale') stale = true;
		else missing.add(at);
		review?.show();
	});
	let watching: IntersectionObserver | null = null;

	const focusTile = (at: number, scroll: boolean): void => {
		const [from, to] = [tiles[cursor], tiles[at]];
		if (from !== undefined) from.tabIndex = -1;
		if (to === undefined) return;
		cursor = at;
		to.tabIndex = 0;
		to.focus({ preventScroll: !scroll });
	};

	const blur = (): void => {
		if (doc.activeElement instanceof HTMLElement) doc.activeElement.blur();
	};

	/** 한 줄에 놓인 칸 수. 창의 너비를 따라 바뀌므로 그때그때 센다 */
	const columns = (): number => {
		const tops = Array.from(list.children, (item) => (item instanceof HTMLElement ? item.offsetTop : 0));
		const second = tops.findIndex((top) => top !== tops[0]);
		return second === -1 ? tiles.length : second;
	};

	/** 덮을 곳을 비활성화하기 전에 복구 단추를 꺼내고, 지금 자리에서 칸을 둘러보게 한다. */
	const open = (): void => {
		owed = false;
		returnTo = doc.activeElement instanceof HTMLElement && doc.activeElement !== doc.body ? doc.activeElement : null;
		if (tiles.length === 0) deck.stops.forEach(buildTile);
		mark();
		if (review) head.append(returnButton, filter);
		place.moveConnection(head);
		for (const part of place.covered) part.setAttribute('inert', '');
		panel.hidden = false;
		watchMarks(true);
		root.dataset.overview = '';
		toggle.setAttribute('aria-expanded', 'true');
		// 발표 화면의 판이 달라 자리가 이 창보다 많으면 끝 칸에 둔다. 초점을 받는 칸이 없으면 키보드로 둘러볼 수 없다
		const from = Math.max(0, Math.min(current ?? 0, tiles.length - 1));
		focusTile(from, false);
		// 앞 줄도 함께 보이게 한 줄 위부터 보인다. 줄이 중간에서 잘리지 않는다
		tiles[Math.max(0, from - columns())]?.scrollIntoView({ block: 'start' });
		if (line === null) return;
		watching = new IntersectionObserver((entries) => {
			for (const { target, isIntersecting } of entries) line.see(tiles.findIndex((tile) => tile === target), isIntersecting);
		}, { root: list });
		for (const tile of tiles) watching.observe(tile);
		missing.clear();
		stale = false;
		line.open(from);
	};

	/**
	 * 고르지 않았으면 초점은 열기 전으로 돌아간다. 초점 없이 열었으면 없는 채로 둔다. 고른 뒤에는 「다음」으로 간다. 열기 전 단추로
	 * 돌아가면 이어 누른 스페이스가 덱을 넘기지 않고 그 단추를 다시 누른다
	 */
	const shut = (picked: boolean): void => {
		if (panel.hidden) return;
		watchMarks(false);
		review?.close();
		list.hidden = false;
		returnButton.hidden = true;
		filter.remove();
		filter.setAttribute('aria-pressed', 'false');
		line?.close();
		watching?.disconnect();
		watching = null;
		for (const part of place.covered) part.removeAttribute('inert');
		delete root.dataset.overview;
		place.moveConnection(null);
		// 덮은 구역을 되돌린 뒤, 칸을 감추기 전에 초점을 옮긴다. 감춘 요소는 초점을 받지 못한다
		const to = picked ? next : returnTo;
		if (to?.isConnected === true && !to.hidden && !to.matches(':disabled')) to.focus({ preventScroll: true });
		else if (picked || to === null) blur();
		else toggle.focus({ preventScroll: true });
		owed = picked && doc.activeElement !== next;
		returnTo = null;
		panel.hidden = true;
		toggle.setAttribute('aria-expanded', 'false');
	};
	const close = (): void => shut(false);

	/** 「다음」이 켜지면 남은 초점을 옮긴다. 그사이 다른 곳에 놓인 초점은 빼앗지 않는다 */
	const settle = (): void => {
		if (!owed || next.disabled) return;
		owed = false;
		if (doc.activeElement === null || doc.activeElement === doc.body) next.focus({ preventScroll: true });
	};

	const isOpen = (): boolean => !panel.hidden;
	const flip = (): void => (isOpen() ? close() : open());

	const review = options && createReview(panel, deck, options, (at) => {
		line?.see(at, true);
		return tiles[at]?.querySelector('img') ?? (stale ? 'stale' : missing.has(at) ? 'missing' : null);
	}, (at) => {
		if (!usable || !options.current()) return;
		choose(at);
		shut(true);
	});
	if (review) {
		returnButton.addEventListener('click', close);
		filter.addEventListener('click', () => {
			list.hidden = !list.hidden;
			watchMarks(!list.hidden);
			returnButton.hidden = !list.hidden || usable;
			filter.setAttribute('aria-pressed', String(list.hidden));
			if (list.hidden) review.open();
			else {
				review.close();
				focusTile(cursor, true);
			}
		});
		panel.addEventListener('keydown', (event) => {
			if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229 && !event.repeat && review.cancel()) event.preventDefault();
		});
	}
	const move = (step: TileStep): void => {
		if (list.hidden) return review?.move(step, filter);
		const last = tiles.length - 1;
		const row = step === 'up' || step === 'down' ? columns() : 0;
		const lastRow = row > 0 && Math.floor(cursor / row) === Math.floor(last / row);
		const to: Record<TileStep, number> = {
			left: Math.max(0, cursor - 1),
			right: Math.min(last, cursor + 1),
			up: cursor < row ? cursor : cursor - row,
			// 마지막 줄이 짧으면 그 줄의 끝 칸으로 간다
			down: lastRow ? cursor : Math.min(last, cursor + row),
			first: 0,
			last,
			here: cursor
		};
		focusTile(to[step], true);
	};

	const onToggle = (event: MouseEvent): void => {
		event.preventDefault();
		// 마우스나 손가락으로 눌렀으면 단추에 초점을 남기지 않는다. 남기면 닫은 뒤의 스페이스가 덱을 넘기지 않고 전체 보기를 다시 연다
		if (event.detail > 0) toggle.blur();
		flip();
	};
	const onPick = (event: Event): void => {
		const tile = event.target instanceof Element ? event.target.closest('.ph-overview-tile') : null;
		if (!(tile instanceof HTMLButtonElement) || !usable) return;
		choose(Number(tile.dataset.at));
		shut(true);
	};
	toggle.addEventListener('click', onToggle);
	list.addEventListener('click', onPick);

	return {
		updateNotes: () => { if (tiles.length) deck.stops.forEach(updateNote); },
		keepReviewScroll: () => review?.keepScroll(),
		isOpen, toggle: flip, close, move,
		draw: (at, canChoose) => {
			settle();
			review?.draw();
			if (at === current && canChoose === usable) return;
			current = at;
			usable = canChoose;
			returnButton.hidden = !list.hidden || usable;
			mark();
		},
		stop: () => {
			watchMarks(false);
			review?.stop();
			line?.close();
			watching?.disconnect();
			toggle.removeEventListener('click', onToggle);
			list.removeEventListener('click', onPick);
			panel.remove();
		}
	};
}
