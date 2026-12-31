import { describe, expect, it } from 'vitest';
import { THEME_COLOR_NAMES, THEME_CONTRACT, THEME_CONTRACT_DEFAULTS, THEME_FONT_FAMILY_NAMES } from './core.ts';

// 설계 13절이 적은 배치 값
const LAYOUT = [
	'--layout-margin-top',
	'--layout-margin-bottom',
	'--layout-margin-left',
	'--layout-margin-right',
	'--layout-title-top',
	'--layout-title-align',
	'--layout-title-max-width',
	'--layout-title-gap',
	'--layout-columns',
	'--layout-column-gap',
	'--layout-page-number-align',
	'--layout-page-number-bottom',
	'--layout-page-number-font-size',
	'--layout-page-number-color',
	'--layout-source-align',
	'--layout-source-bottom',
	'--layout-source-font-size',
	'--layout-source-color'
];

// 설계 13절이 적은 차트 꼴: 축, 격자, 계열 색 여섯, 강조색, 눈금·라벨 글자, 숫자 글꼴 특성
const CHART = [
	'--chart-axis-color',
	'--chart-axis-width',
	'--chart-grid-color',
	'--chart-grid-width',
	'--chart-series-1',
	'--chart-series-2',
	'--chart-series-3',
	'--chart-series-4',
	'--chart-series-5',
	'--chart-series-6',
	'--chart-highlight-color',
	'--chart-tick-font-size',
	'--chart-tick-color',
	'--chart-label-font-size',
	'--chart-label-color',
	'--chart-font-variant-numeric'
];

describe('THEME_CONTRACT', () => {
	it('THEME_CONTRACT 에 설계 13절의 배치 값과 차트 꼴 항목마다 이름이 있고, 이름이 겹치지 않는다', () => {
		for (const name of [...LAYOUT, ...CHART]) expect(THEME_CONTRACT).toContain(name);
		expect(THEME_CONTRACT.filter((name) => name.startsWith('--layout-'))).toEqual(LAYOUT);
		expect(THEME_CONTRACT.filter((name) => name.startsWith('--chart-'))).toEqual(CHART);
		expect(new Set(THEME_CONTRACT).size).toBe(THEME_CONTRACT.length);
		expect(THEME_CONTRACT).toHaveLength(120);
	});

	it('선택 이름의 기본값은 계약 이름이나 앞서 정한 선택 이름만 부르고, 그래프 글자의 여섯 역할마다 크기, 굵기, 색이 있다', () => {
		expect(THEME_CONTRACT_DEFAULTS['--layout-title-clearance']).toBe('16px');
		const known = new Set(THEME_CONTRACT);
		for (const [name, value] of Object.entries(THEME_CONTRACT_DEFAULTS)) {
			expect(known.has(name), `${name} 은 계약에 없다`).toBe(false);
			const called = [...value.matchAll(/var\((--[a-z0-9-]+)\)/g)].map(([, used = '']) => used);
			if (name !== '--layout-title-clearance') expect(called.length).toBeGreaterThan(0);
			expect(called.every((used) => known.has(used)), `${name}: ${value}`).toBe(true);
			known.add(name);
		}
		for (const role of ['label', 'tick', 'legend', 'name', 'value', 'value-strong']) {
			for (const part of ['font-size', 'font-weight', 'color']) expect(known, role).toContain(`--chart-${role}-${part}`);
		}
	});

	it('이름은 모두 -- 로 시작하는 소문자·숫자·하이픈이다', () => {
		for (const name of THEME_CONTRACT) expect(name).toMatch(/^--[a-z0-9]+(-[a-z0-9]+)*$/);
	});

	it('엔진 화면의 값과 장면에 맡긴 값은 계약에 없다', () => {
		const outside = ['--control-', '--progress-', '--z-', '--shadow-', '--spacing-canvas-padding-', '--scene-'];
		for (const prefix of outside) expect(THEME_CONTRACT.filter((name) => name.startsWith(prefix))).toEqual([]);
		for (const name of ['--layout-sidebar-width', '--blur-glass', '--radius-glass']) {
			expect(THEME_CONTRACT).not.toContain(name);
		}
	});

	it('THEME_COLOR_NAMES 는 계약의 색 역할 열셋이다', () => {
		expect(THEME_COLOR_NAMES).toEqual(THEME_CONTRACT.filter((name) => name.startsWith('--color-')));
		expect(THEME_COLOR_NAMES).toHaveLength(13);
		expect(THEME_COLOR_NAMES).toContain('--color-accent');
	});

	it('THEME_FONT_FAMILY_NAMES 는 계약의 부분집합이고 글꼴 가족 셋이다', () => {
		expect(THEME_FONT_FAMILY_NAMES).toEqual(['--font-sans', '--font-heading', '--font-mono']);
		for (const name of THEME_FONT_FAMILY_NAMES) expect(THEME_CONTRACT).toContain(name);
	});
});
