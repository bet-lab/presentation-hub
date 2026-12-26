import { expect, test } from 'vitest';
import { chosenRatio, chosenTheme } from './preview-look.values.ts';
import { themeChoices } from './preview-look.wire.ts';

const themes = { default: { css: 'd.css', fonts: [] }, night: { css: 'n.css', fonts: [] }, paper: { css: 'p.css', fonts: [] } };

test('주소의 테마가 이 세대에 없으면 기본 테마로, 모르는 화면비면 16:9로 그린다', () => {
	expect(chosenTheme(themes, 'paper')).toBe('paper');
	for (const wanted of [null, '', 'gone', 'toString']) expect(chosenTheme(themes, wanted)).toBe('default');
	expect(chosenRatio('16:10')).toBe('16:10');
	for (const wanted of [null, '', '4:3']) expect(chosenRatio(wanted)).toBe('16:9');
});

test('이 세대에 실린 테마만 이름으로 고르게 하고, 기본 테마를 맨 앞에 둔다', () => {
	const listed = { themes: [{ id: 'paper', name: '종이' }, { id: 'night', name: '종이' }, { id: 'draft', name: '새 테마' }], writable: true };
	expect(themeChoices(themes, listed)).toEqual([
		{ id: 'default', name: 'default' }, { id: 'night', name: '종이 (night)' }, { id: 'paper', name: '종이 (paper)' }
	]);
	// 이름을 읽지 못해도 id 로 고른다
	for (const raw of [undefined, { message: '닫혔다' }]) {
		expect(themeChoices(themes, raw).map((theme) => theme.name)).toEqual(['default', 'night', 'paper']);
	}
});
