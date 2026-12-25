/** 장면 카드 격자를 하나의 탭 위치로 쓴다. 카드의 폭이 묶음마다 달라 열 수로 셈하지 않고 실제 자리로 위아래 이웃을 찾는다. */
type Box = Pick<DOMRect, 'left' | 'right' | 'top'>;

/** at 번째 카드에서 key 를 눌렀을 때 초점이 갈 카드의 번호. 갈 곳이 없거나 격자가 듣지 않는 키면 null 이다 */
export function cardAfter(key: string, at: number, boxes: readonly Box[]): number | null {
	const near = (to: number) => boxes[to] ? to : null;
	if (key === 'ArrowLeft') return near(at - 1);
	if (key === 'ArrowRight') return near(at + 1);
	if (key === 'Home') return near(0);
	if (key === 'End') return near(boxes.length - 1);
	const here = boxes[at];
	if (!here || (key !== 'ArrowUp' && key !== 'ArrowDown')) return null;
	const way = key === 'ArrowDown' ? 1 : -1;
	const middle = (box: Box) => (box.left + box.right) / 2;
	let best: number | null = null;
	let nearest = [Infinity, Infinity];
	for (const [index, box] of boxes.entries()) {
		// 같은 줄의 카드는 그림 해상도 때문에 1px 이내로 어긋날 수 있다
		const row = Math.round((box.top - here.top) * way);
		if (row <= 1) continue;
		const aside = Math.abs(middle(box) - middle(here));
		if (row < (nearest[0] ?? 0) - 1 || (Math.abs(row - (nearest[0] ?? 0)) <= 1 && aside < (nearest[1] ?? 0))) {
			best = index;
			nearest = [row, aside];
		}
	}
	return best;
}

/** 목록 창에 카드가 온전히 보이게 할 스크롤의 양(px). 이미 보이면 0 이고, 가려졌으면 창의 가운데로 온다 */
export function scrollToCard(list: Pick<DOMRect, 'top' | 'bottom'>, card: Pick<DOMRect, 'top' | 'bottom'>): number {
	if (card.top >= list.top && card.bottom <= list.bottom) return 0;
	return (card.top + card.bottom - list.top - list.bottom) / 2;
}
