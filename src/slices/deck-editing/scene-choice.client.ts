/** 장면과 슬라이드를 고르는 칸의 차례와 그림 주소, 칸 사이를 오가는 키. */
import type { EditorView } from './editor.client.ts';
import { rowAfter } from './segment-moves.client.ts';
import type { Shot } from './take-view.client.ts';

/** 허브의 기본 장면을 덱에서 쓰는 차례로 적은 것. 편집기의 「템플릿」은 이 차례다. 내용 리포의 장면은 그것을 쓴 슬라이드로 고른다 */
export const TEMPLATES = [
	'title', 'cover', 'section', 'two-column', 'big-number', 'chart', 'table', 'comparison', 'timeline', 'full-image', 'image-grid',
	'key-question', 'free-layout', 'pan-board', 'placeholder'
] as const;

/** 넣을 수 있는 템플릿. 미리보기 내용이 없는 장면은 넣을 수 없다 */
export const templatesIn = ({ generation, previews }: Pick<EditorView, 'generation' | 'previews'>) =>
	TEMPLATES.flatMap((id) => Object.hasOwn(previews, id) ? generation.sceneMetas.scenes.find((scene) => scene.id === id) ?? [] : []);

/** 장면의 미리보기 내용을 384px 폭으로 그린 그림. 세대가 같으면 그림도 같다 */
export function sceneShot({ generation, workspace }: { generation: Pick<EditorView['generation'], 'id'>; workspace?: string }, id: string): Shot {
	const prefix = workspace === undefined ? '' : '/w/' + encodeURIComponent(workspace);
	return {
		key: `scene ${generation.id} ${id}`,
		url: `${prefix}/scenes/${encodeURIComponent(id)}/thumbnail?generation=${encodeURIComponent(generation.id)}&width=384`
	};
}

/** 한 줄에 놓인 칸의 수. 폭에 따라 달라져 칸의 위쪽 좌표로 센다 */
function columnsIn(tops: readonly number[]): number {
	const next = tops.findIndex((top) => top !== tops[0]);
	return Math.max(1, next < 0 ? tops.length : next);
}

/**
 * 키를 눌렀을 때 갈 칸의 번호. cells는 칸마다의 위아래 끝이고 page는 한 화면에 보이는 높이다. 첫 줄에서 위로 가면 검색 칸이다.
 * 한 화면은 슬라이드 목록과 같은 규칙으로 줄을 세고 같은 열에 선다. 그 열이 빈 마지막 줄이면 마지막 칸이다. 격자가 받지 않는 키면 null이다
 */
export function stepCell(
	{ cells, at, page }: { cells: readonly Pick<DOMRect, 'top' | 'bottom'>[]; at: number; page: number }, key: string
): number | 'search' | null {
	const last = cells.length - 1;
	const columns = columnsIn(cells.map(({ top }) => top));
	const row = Math.floor(at / columns);
	switch (key) {
		case 'ArrowLeft': return Math.max(0, at - 1);
		case 'ArrowRight': return Math.min(last, at + 1);
		case 'ArrowUp': return at < columns ? 'search' : at - columns;
		case 'ArrowDown': return (row + 1) * columns > last ? at : Math.min(last, at + columns);
		case 'Home': return 0;
		case 'End': return last;
		case 'PageUp':
		case 'PageDown': {
			const heads = cells.filter((_, index) => index % columns === 0);
			// 줄마다 아래 간격까지 세고 화면에도 간격 하나를 더한다. 마지막에 보이는 줄 아래의 간격은 화면에 들지 않아도 된다
			const gap = heads[0] && heads[1] ? heads[1].top - heads[0].bottom : 0;
			const to = rowAfter(key, row, heads.map(({ top, bottom }) => bottom - top + gap), page + gap);
			return to === null ? null : Math.min(last, to * columns + at % columns);
		}
		default: return null;
	}
}

/** 칸을 담고 굴러가는 상자에서 한 번에 보이는 높이. 굴러가는 상자가 없으면 창의 높이다 */
function pageOf(cell: Element): number {
	for (let box = cell.parentElement; box; box = box.parentElement) {
		if (box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY)) return Math.min(box.clientHeight, innerHeight);
	}
	return innerHeight;
}

/** 칸에 초점을 두고 보이는 곳으로 굴린다. 이미 초점이 있던 칸은 초점을 다시 주어도 화면이 굴러가지 않는다 */
export function goToCell(cell: HTMLElement | undefined): void {
	cell?.focus();
	cell?.scrollIntoView({ block: 'nearest' });
}

/** 화면에 놓인 칸들에서 at 번째 칸에 초점을 두고 키를 눌렀을 때 갈 곳. stepCell의 답이다 */
export function cellAfter(cells: readonly Element[], at: number, key: string): ReturnType<typeof stepCell> {
	const cell = cells[at];
	return cell ? stepCell({ cells: cells.map((item) => item.getBoundingClientRect()), at, page: pageOf(cell) }, key) : null;
}
