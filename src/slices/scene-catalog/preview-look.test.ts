import { expect, test } from 'vitest';
import { chosenRatio, chosenTheme, ratioOf } from './preview-look.values.ts';
import { themeChoices } from './preview-look.wire.ts';

const themes = { default: { css: 'd.css', fonts: [] }, night: { css: 'n.css', fonts: [] }, paper: { css: 'p.css', fonts: [] } };

test('주소의 테마가 이 세대에 없으면 기본 테마로, 모르는 화면비면 16:9로 그린다', () => {
	expect(chosenTheme(themes, 'paper')).toBe('paper');
	for (const wanted of [null, '', 'gone', 'toString']) expect(chosenTheme(themes, wanted)).toBe('default');
	expect(chosenRatio('16:10')).toBe('16:10');
	for (const wanted of [null, '', '4:3']) expect(chosenRatio(wanted)).toBe('16:9');
});

test('고르지 않은 테마와 화면비는 넣을 덱의 것을 따르고, 직접 고른 값이 앞선다', () => {
	expect(chosenTheme(themes, null, 'night')).toBe('night');
	expect(chosenTheme(themes, 'gone', 'night')).toBe('night');
	expect(chosenTheme(themes, 'default', 'night')).toBe('default');
	expect(chosenTheme(themes, null, 'gone')).toBe('default');
	expect(chosenRatio(null, '16:10')).toBe('16:10');
	expect(chosenRatio('16:9', '16:10')).toBe('16:9');
	expect(ratioOf({ w: 1280, h: 800 })).toBe('16:10');
	expect(ratioOf({ w: 1920, h: 1080 })).toBe('16:9');
});

test('이 세대에 실린 테마만 이름으로 고르게 하고, 기본 테마를 「기본」으로 맨 앞에 둔다', () => {
	const listed = { themes: [{ id: 'paper', name: '종이' }, { id: 'night', name: '종이' }, { id: 'draft', name: '새 테마' }], writable: true };
	expect(themeChoices(themes, listed)).toEqual([
		{ id: 'default', name: '기본' }, { id: 'night', name: '종이 (night)' }, { id: 'paper', name: '종이 (paper)' }
	]);
	// 이름을 읽지 못해도 id 로 고른다
	for (const raw of [undefined, { message: '닫혔다' }]) {
		expect(themeChoices(themes, raw).map((theme) => theme.name)).toEqual(['기본', 'night', 'paper']);
	}
});
