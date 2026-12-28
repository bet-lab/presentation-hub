import { describe, expect, it } from 'vitest';
import { sceneShot, stepCell, templatesIn } from './scene-choice.client.ts';

describe('장면을 고르는 칸', () => {
	/** 높이 100px인 줄에 columns개씩 놓은 칸 count개. 줄 사이는 10px이고 한 화면에 page만큼 보인다 */
	const grid = (count: number, columns: number, tops = (row: number) => row * 110, page = 350) => {
		const cells = Array.from({ length: count }, (_, index) => tops(Math.floor(index / columns))).map((top) => ({ top, bottom: top + 100 }));
		return (at: number, key: string) => stepCell({ cells, at, page }, key);
	};

	it('네 방향키로 오가고 첫 줄 위는 검색 칸이다', () => {
		const step = grid(7, 2);
		expect([step(0, 'ArrowRight'), step(1, 'ArrowRight'), step(1, 'ArrowLeft'), step(0, 'ArrowDown'), step(5, 'ArrowUp')]).toEqual([1, 2, 0, 2, 3]);
		expect([step(0, 'ArrowUp'), step(1, 'ArrowUp')]).toEqual(['search', 'search']);
		// 마지막 줄이 덜 찼으면 아래로 갈 때 마지막 칸에 선다. 더 갈 곳이 없으면 그 자리다.
		expect([step(5, 'ArrowDown'), step(6, 'ArrowDown'), step(6, 'ArrowRight'), step(0, 'ArrowLeft')]).toEqual([6, 6, 6, 0]);
		expect(grid(8, 2)(6, 'ArrowDown')).toBe(6);
		expect(step(3, 'Enter')).toBeNull();
	});

	it('Home과 End는 처음과 마지막 칸이고, PageUp과 PageDown은 한 화면만큼 같은 열로 간다', () => {
		const step = grid(29, 3);
		expect([step(14, 'Home'), step(14, 'End')]).toEqual([0, 28]);
		// 350px에는 석 줄이 들어가므로 두 줄 떨어진 곳으로 간다
		expect([step(1, 'PageDown'), step(13, 'PageDown'), step(13, 'PageUp')]).toEqual([7, 19, 7]);
		// 끝에서는 마지막 줄에 서고, 그 열이 비었으면 마지막 칸이다. 첫 줄에서 위로는 검색 칸으로 나가지 않는다
		expect([step(22, 'PageDown'), step(23, 'PageDown'), step(28, 'PageDown'), step(4, 'PageUp'), step(1, 'PageUp')]).toEqual([28, 28, 28, 1, 1]);
	});

	it('줄 사이의 간격은 보이는 줄 사이에서만 센다', () => {
		// 석 줄과 그 사이의 간격 둘이면 320px이다. 셋째 줄 아래의 간격은 세지 않는다
		const step = (page: number) => grid(9, 1, undefined, page)(0, 'PageDown');
		expect([step(319), step(320)]).toEqual([1, 2]);
	});

	it('한 줄에 칸이 하나인 목록과 한 줄뿐인 격자에서도 맞고, 한 화면보다 긴 줄도 하나는 간다', () => {
		const list = grid(8, 1);
		expect([list(0, 'PageDown'), list(7, 'PageUp'), list(3, 'ArrowDown'), list(0, 'ArrowUp')]).toEqual([2, 5, 4, 'search']);
		const row = grid(3, 3);
		expect([row(0, 'End'), row(1, 'PageDown'), row(1, 'ArrowDown'), row(2, 'Home')]).toEqual([2, 1, 1, 0]);
		expect(grid(6, 2, (at) => at * 500)(1, 'PageDown')).toBe(3);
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
