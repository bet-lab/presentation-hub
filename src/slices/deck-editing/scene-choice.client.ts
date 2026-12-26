/** 장면을 고르는 칸의 그림 주소와 방향키. */
import type { EditorView } from './editor.client.ts';
import type { Shot } from './take-view.client.ts';

/** 장면의 미리보기 내용을 그린 그림. 세대가 같으면 그림도 같다 */
export function sceneShot({ generation, workspace }: { generation: Pick<EditorView['generation'], 'id'>; workspace?: string }, id: string): Shot {
	const prefix = workspace === undefined ? '' : '/w/' + encodeURIComponent(workspace);
	return {
		key: `scene ${generation.id} ${id}`,
		url: `${prefix}/scenes/${encodeURIComponent(id)}/thumbnail?generation=${encodeURIComponent(generation.id)}`
	};
}

/** 한 줄에 놓인 칸의 수. 폭에 따라 달라져 칸의 위쪽 좌표로 센다 */
export function columnsIn(tops: readonly number[]): number {
	const next = tops.findIndex((top) => top !== tops[0]);
	return Math.max(1, next < 0 ? tops.length : next);
}

/** 방향키로 갈 칸의 번호. 첫 줄에서 위로 가면 검색 칸이고, 방향키가 아니면 null이다 */
export function stepCell({ count, columns, at }: { count: number; columns: number; at: number }, key: string): number | 'search' | null {
	switch (key) {
		case 'ArrowLeft': return Math.max(0, at - 1);
		case 'ArrowRight': return Math.min(count - 1, at + 1);
		case 'ArrowUp': return at < columns ? 'search' : at - columns;
		case 'ArrowDown': return at - at % columns + columns >= count ? at : Math.min(count - 1, at + columns);
		default: return null;
	}
}
