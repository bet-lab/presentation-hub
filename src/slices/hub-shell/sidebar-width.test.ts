import { describe, expect, it } from 'vitest';
import { readShellSettings } from './shell-settings.wire.ts';
import { SidebarWidth } from './sidebar-width.values.ts';

describe('사이드바 너비', () => {
	it('범위는 200–420px 이고 기본은 232px 이다', () => {
		expect([SidebarWidth.MIN.px, SidebarWidth.MAX.px, SidebarWidth.DEFAULT.px]).toEqual([200, 420, 232]);
	});

	it('끌어 고른 값을 범위 안으로 맞추고 px 정수로 둔다', () => {
		expect(SidebarWidth.clamped(300).px).toBe(300);
		expect(SidebarWidth.clamped(300.6).px).toBe(301);
		expect(SidebarWidth.clamped(120).px).toBe(200);
		expect(SidebarWidth.clamped(-50).px).toBe(200);
		expect(SidebarWidth.clamped(1000).px).toBe(420);
		expect(SidebarWidth.clamped(Number.NaN).px).toBe(232);
	});

	it('키보드로 한 칸씩 줄이고 늘려도 범위를 넘지 않는다', () => {
		expect(SidebarWidth.clamped(300).wider().px).toBe(316);
		expect(SidebarWidth.clamped(300).narrower().px).toBe(284);
		expect(SidebarWidth.clamped(410).wider().px).toBe(420);
		expect(SidebarWidth.clamped(205).narrower().px).toBe(200);
		expect(SidebarWidth.MAX.wider()).toEqual(SidebarWidth.MAX);
		expect(SidebarWidth.MIN.narrower()).toEqual(SidebarWidth.MIN);
	});

	it('같은 너비인지 견준다', () => {
		expect(SidebarWidth.clamped(300).equals(SidebarWidth.clamped(300.2))).toBe(true);
		expect(SidebarWidth.clamped(300).equals(SidebarWidth.clamped(301))).toBe(false);
	});
});

describe('쿠키에서 틀의 설정 읽기', () => {
	it('사이드바 부품이 적은 펼침 값은 false 일 때만 접힘이다', () => {
		expect(readShellSettings(undefined, undefined).open).toBe(true);
		expect(readShellSettings('true', undefined).open).toBe(true);
		expect(readShellSettings('false', undefined).open).toBe(false);
		expect(readShellSettings('nope', undefined).open).toBe(true);
	});

	it('적어 둔 너비를 읽는다', () => {
		expect(readShellSettings(undefined, '300').width).toBe(300);
		expect(readShellSettings(undefined, '200').width).toBe(200);
		expect(readShellSettings(undefined, '420').width).toBe(420);
	});

	it('없는 값과 숫자가 아닌 값은 기본 너비다', () => {
		for (const raw of [undefined, '', 'abc', '30px', '3e2', '-300', '300.5', ' 300', '0x12c']) {
			expect(readShellSettings(undefined, raw).width, String(raw)).toBe(232);
		}
	});

	it('범위 밖의 값은 가까운 끝으로 맞춘다', () => {
		expect(readShellSettings(undefined, '150').width).toBe(200);
		expect(readShellSettings(undefined, '0').width).toBe(200);
		expect(readShellSettings(undefined, '9999').width).toBe(420);
	});
});
