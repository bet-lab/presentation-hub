import { describe, expect, it } from 'vitest';
import { paletteScenesOf } from './shell-generation.wire.ts';

describe('팔레트가 받는 장면', () => {
	it('장면마다 id 와 이름, 장면 화면에서 그 장면을 고르는 물음을 받은 차례대로 싣는다', () => {
		expect(paletteScenesOf({ themeErrors: [], scenes: ['pan-board', 'sample-card', 'title'], sceneNames: ['패닝 보드', '카드', '제목'] })).toEqual([
			{ id: 'pan-board', name: '패닝 보드' },
			{ id: 'sample-card', name: '카드' },
			{ id: 'title', name: '제목' }
		]);
	});

	it('장면이 없으면 비어 있다. 테마 오류는 장면 목록에 닿지 않는다', () => {
		expect(paletteScenesOf({ themeErrors: [], scenes: [], sceneNames: [] })).toEqual([]);
		expect(paletteScenesOf({ themeErrors: [{ theme: 'brand', rule: 'theme-contract', message: '글' }], scenes: [], sceneNames: [] })).toEqual([]);
	});
});
