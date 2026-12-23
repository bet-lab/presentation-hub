// 전체 보기. 정지 자리를 모두 그림과 번호로 펼쳐 놓고 하나를 고른다. 지금·다음·노트를 덮고, 시계와 아래 줄은 그대로 둔다.
// 덮인 구역은 감추기만 한다. 두 미리보기 문서를 다시 싣지 않으므로 닫으면 바로 지금 자리를 보인다.
// 고르는 일은 choose 가 맡는다(자리 띠와 같은 명령을 보낸다). 이어지지 않았으면 칸을 둘러볼 수는 있어도 고르지 못한다.
// 이 창은 발표 화면과 한 스레드를 함께 쓴다. 칸은 처음 열 때 만들어 그대로 두고 쓰고, 그림은 줄 하나로 천천히 받는다.
import type { PresenterDeck, StopNotes } from './boot.model.ts';
import type { OverviewKeys, TileStep } from './keys.client.ts';
import { beatsBySegment, beatText, button, element, stopLabel } from './parts.client.ts';
import { createPictureLine, type LoadPicture } from './pictures.client.ts';

export type Overview = OverviewKeys & {
	/** 지금 자리와 고를 수 있는지를 칸에 적는다 */
	draw(at: number | null, usable: boolean): void;
	stop(): void;
};

/** 전체 보기를 놓을 곳. covered 는 연 동안 감출 것, toggle 은 여는 단추다 */
export type OverviewPlace = {
	readonly root: HTMLElement;
	/** 이 요소 바로 뒤에 놓는다. 탭이 시계, 칸, 아래 줄 차례로 지난다 */
	readonly before: HTMLElement;
	readonly toggle: HTMLButtonElement;
	/** 고른 뒤 초점을 둘 「다음」 단추 */
	readonly next: HTMLButtonElement;
	readonly covered: readonly HTMLElement[];
};

const ID = 'ph-presenter-overview';

/** 노트의 첫 줄. 멈춤점 노트가 그 자리를 더 잘 가리키므로 먼저 쓴다 */
const firstLine = (stop: StopNotes): string => (stop.beatNotes ?? stop.notes)?.text.trim().split('\n')[0]?.trim() ?? '';

export function createOverview(place: OverviewPlace, deck: PresenterDeck, choose: (at: number) => void, load?: LoadPicture): Overview {
	const { root, toggle, next } = place;
	const doc = root.ownerDocument;
	const beats = beatsBySegment(deck);
	const panel = element(doc, 'section', 'ph-overview');
	panel.id = ID;
	panel.hidden = true;
	panel.setAttribute('aria-labelledby', `${ID}-label`);
	const label = element(doc, 'h2', 'ph-presenter-label', '전체 보기');
	label.id = `${ID}-label`;
	const list = element(doc, 'ol', 'ph-overview-list');
	panel.dataset.pictures = load === undefined ? 'none' : 'some';
	panel.append(label, list);
	place.before.after(panel);
	toggle.setAttribute('aria-expanded', 'false');
	toggle.setAttribute('aria-controls', ID);

	const tiles: HTMLButtonElement[] = [];
	let current: number | null = null;
	let usable = false;
	/** 탭으로 닿는 칸. 화살표가 옮긴다 */
	let cursor = 0;
	let returnTo: HTMLElement | null = null;

	const buildTile = (stop: StopNotes, at: number): void => {
		const item = element(doc, 'li', 'ph-overview-item');
		if (deck.stops[at + 1]?.segment.equals(stop.segment)) item.dataset.joined = '';
		const tile = button(doc, 'ph-overview-tile', '');
		tile.dataset.at = String(at);
		tile.tabIndex = -1;
		const number = String(at + 1);
		const note = firstLine(stop);
		// 이름은 칸에 보이는 글을 보이는 차례로 품는다. 그림이 노트를 덮은 뒤에도 노트로 자리를 가릴 수 있다
		tile.setAttribute('aria-label', [stopLabel(stop, at, beats), note].filter((part) => part !== '').join(', '));
		const box = element(doc, 'span', 'ph-overview-box');
		box.append(element(doc, 'span', 'ph-overview-large', number));
		const caption = element(doc, 'span', 'ph-overview-caption');
		caption.append(
			element(doc, 'span', 'ph-overview-number', number),
			' ',
			element(doc, 'span', 'ph-overview-where', `구간 ${stop.segment.value + 1} ${beatText(stop, beats)}`)
		);
		tile.append(box, ' ', caption, ' ', element(doc, 'span', 'ph-overview-note', note));
		item.append(tile);
		list.append(item);
		tiles.push(tile);
	};

	const mark = (): void => {
		tiles.forEach((tile, at) => {
			if (at === current) tile.setAttribute('aria-current', 'step');
			else tile.removeAttribute('aria-current');
			tile.setAttribute('aria-disabled', String(!usable));
		});
	};

	const line = load === undefined ? null : createPictureLine(deck.stops.length, load, (at, image) => {
		const tile = tiles[at];
		if (tile === undefined) return;
		image.className = 'ph-overview-image';
		tile.querySelector('.ph-overview-box')?.append(image);
		tile.dataset.picture = '';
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

	const open = (): void => {
		returnTo = doc.activeElement instanceof HTMLElement && doc.activeElement !== doc.body ? doc.activeElement : null;
		if (tiles.length === 0) deck.stops.forEach(buildTile);
		mark();
		for (const part of place.covered) part.setAttribute('inert', '');
		panel.hidden = false;
		root.dataset.overview = '';
		toggle.setAttribute('aria-expanded', 'true');
		const from = current ?? 0;
		focusTile(from, false);
		// 앞 줄도 함께 보이게 한 줄 위부터 보인다. 줄이 중간에서 잘리지 않는다
		tiles[Math.max(0, from - columns())]?.scrollIntoView({ block: 'start' });
		if (line === null) return;
		watching = new IntersectionObserver((entries) => {
			for (const { target, isIntersecting } of entries) line.see(tiles.findIndex((tile) => tile === target), isIntersecting);
		}, { root: list });
		for (const tile of tiles) watching.observe(tile);
		line.open(from);
	};

	/**
	 * 고르지 않았으면 초점은 열기 전으로 돌아간다. 초점 없이 열었으면 없는 채로 둔다. 고른 뒤에는 「다음」으로 간다. 열기 전 단추로
	 * 돌아가면 이어 누른 스페이스가 덱을 넘기지 않고 그 단추를 다시 누른다
	 */
	const shut = (picked: boolean): void => {
		line?.close();
		watching?.disconnect();
		watching = null;
		for (const part of place.covered) part.removeAttribute('inert');
		delete root.dataset.overview;
		// 덮은 구역을 되돌린 뒤, 칸을 감추기 전에 초점을 옮긴다. 감춘 요소는 초점을 받지 못한다
		const to = picked ? next : returnTo;
		if (to?.isConnected === true && !to.matches(':disabled')) to.focus({ preventScroll: true });
		else if (picked || to === null) blur();
		else toggle.focus({ preventScroll: true });
		returnTo = null;
		panel.hidden = true;
		toggle.setAttribute('aria-expanded', 'false');
	};
	const close = (): void => shut(false);

	const isOpen = (): boolean => !panel.hidden;
	const flip = (): void => (isOpen() ? close() : open());

	const move = (step: TileStep): void => {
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

	const onToggle = (event: Event): void => {
		event.preventDefault();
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
		isOpen, toggle: flip, close, move,
		draw: (at, canChoose) => {
			if (at === current && canChoose === usable) return;
			current = at;
			usable = canChoose;
			mark();
		},
		stop: () => {
			line?.close();
			watching?.disconnect();
			toggle.removeEventListener('click', onToggle);
			list.removeEventListener('click', onPick);
			panel.remove();
		}
	};
}
