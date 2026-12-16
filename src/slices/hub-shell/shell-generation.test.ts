import { describe, expect, it } from 'vitest';
import { paletteScenesOf } from './shell-generation.wire.ts';

describe('팔레트가 받는 장면', () => {
	it('장면마다 id 와 장면 화면에서 그 장면을 고르는 물음을 받은 차례대로 싣는다', () => {
		expect(paletteScenesOf({ themeErrors: [], scenes: ['pan-board', 'sample-card', 'title'] })).toEqual([
			{ id: 'pan-board', search: '?scene=pan-board' },
			{ id: 'sample-card', search: '?scene=sample-card' },
			{ id: 'title', search: '?scene=title' }
		]);
	});

	it('물음의 값은 주소의 꼴로 적는다', () => {
		expect(paletteScenesOf({ themeErrors: [], scenes: ['a&b=c'] })).toEqual([{ id: 'a&b=c', search: '?scene=a%26b%3Dc' }]);
	});

	it('장면이 없으면 비어 있다. 테마 오류는 장면 목록에 닿지 않는다', () => {
		expect(paletteScenesOf({ themeErrors: [], scenes: [] })).toEqual([]);
		expect(paletteScenesOf({ themeErrors: [{ theme: 'brand', rule: 'theme-contract', message: '글' }], scenes: [] })).toEqual([]);
	});
});
