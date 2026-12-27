import { describe, expect, it } from 'vitest';
import { columnsIn, sceneShot, stepCell, templatesIn } from './scene-choice.client.ts';

describe('장면을 고르는 칸', () => {
	it('네 방향키로 오가고 첫 줄 위는 검색 칸이다', () => {
		const step = (at: number, key: string) => stepCell({ count: 7, columns: 2, at }, key);
		expect([step(0, 'ArrowRight'), step(1, 'ArrowRight'), step(1, 'ArrowLeft'), step(0, 'ArrowDown'), step(5, 'ArrowUp')]).toEqual([1, 2, 0, 2, 3]);
		expect([step(0, 'ArrowUp'), step(1, 'ArrowUp')]).toEqual(['search', 'search']);
		// 마지막 줄이 덜 찼으면 아래로 갈 때 마지막 칸에 선다. 더 갈 곳이 없으면 그 자리다.
		expect([step(5, 'ArrowDown'), step(6, 'ArrowDown'), step(6, 'ArrowRight'), step(0, 'ArrowLeft')]).toEqual([6, 6, 6, 0]);
		expect(stepCell({ count: 8, columns: 2, at: 6 }, 'ArrowDown')).toBe(6);
		expect(step(3, 'Enter')).toBeNull();
	});

	it('한 줄에 든 칸의 수는 칸의 위치에서 센다', () => {
		expect(columnsIn([10, 10, 110, 110, 210])).toBe(2);
		expect(columnsIn([10, 110])).toBe(1);
		expect(columnsIn([10, 10, 10])).toBe(3);
		expect(columnsIn([])).toBe(1);
	});

	it('그림의 이름과 주소는 세대와 작업 공간을 따른다', () => {
		const generation = { id: 'a1' };
		expect(sceneShot({ generation }, 'chart')).toEqual({ key: 'scene a1 chart', url: '/scenes/chart/thumbnail?generation=a1&width=384' });
		expect(sceneShot({ generation, workspace: 'new-deck' }, 'chart').url).toBe('/w/new-deck/scenes/chart/thumbnail?generation=a1&width=384');
	});

	it('템플릿은 정한 차례로 놓고, 내용 리포의 장면과 미리보기 내용이 없는 장면은 뺀다', () => {
		const metas = ['chart', 'mine', 'title', 'table'].map((id) => ({
			id, version: 1, name: id, kind: 'slide' as const, fields: {}, anchors: [], beats: null, beatDur: 500, continuable: false, variantOf: null
		}));
		const generation = { id: 'a1', player: '', scenes: {}, themes: {}, sceneMetas: { scenes: metas } };
		expect(templatesIn({ generation, previews: { chart: {}, mine: {}, title: {} } }).map(({ id }) => id)).toEqual(['title', 'chart']);
	});
});
