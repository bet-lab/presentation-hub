import { expect, it } from 'vitest';
import { svelteScene } from '@presentation-hub/scene-kit';
import Scene from './Scene.svelte';

it('값이 같은 셀을 행과 열로 가르고, 채워 넣은 칸에는 원본 주소를 주지 않는다', () => {
	const target = document.createElement('div');
	const mounted = svelteScene(Scene)(target, {
		progress: 0, time: 0, phase: 'active', mode: 'present', seed: 1, canvas: { width: 1280, height: 720 },
		props: { columns: ['항목', '  상반기  '], rows: [['도서', '4', '4'], ['음반', '4'], ['기타', ' ']] }
	});
	try {
		const read = (selector: string) => [...target.querySelectorAll(selector)].map((element) => [
			element.textContent, element.getAttribute('data-object-id'), element.getAttribute('data-object-from'),
			element.getAttribute('data-object-행'), element.getAttribute('data-object-열')
		]);
		expect(read('tr > :nth-child(2)')).toEqual([
			['상반기', '2', '/columns/1', null, '상반기'],
			['4', '1-2', '/rows/0/1', '도서', '상반기'],
			['4', '2-2', '/rows/1/1', '음반', '상반기'],
			['', null, '/rows/2/1', null, null]
		]);
		expect(read('tr > :nth-child(3)')).toEqual([
			['', null, null, null, null],
			['4', '1-3', '/rows/0/2', '도서', null],
			['', null, null, null, null],
			['', null, null, null, null]
		]);
	} finally {
		mounted.destroy();
	}
});
