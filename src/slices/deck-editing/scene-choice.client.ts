/** 장면을 고르는 칸의 차례와 그림 주소, 방향키. */
import type { EditorView } from './editor.client.ts';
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
