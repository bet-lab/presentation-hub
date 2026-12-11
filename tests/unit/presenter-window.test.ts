import { describe, expect, test } from 'vitest';
import { presenterFeatures, type Box } from '../fixtures/probe-shell/presenter-window.ts';

// 기능 문자열을 칸으로 푼다
function parse(features: string): Record<string, string> {
	return Object.fromEntries(features.split(',').map((kv) => kv.split('=') as [string, string]));
}

function boxOf(features: string): Box {
	const f = parse(features);
	return { x: Number(f.left), y: Number(f.top), w: Number(f.width), h: Number(f.height) };
}

const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const inside = (a: Box, s: Box) => a.x >= s.x && a.y >= s.y && a.x + a.w <= s.x + s.w && a.y + a.h <= s.y + s.h;

// 화면 1728×1084(메뉴 막대 아래 33 부터), Safari 자동화 창의 자리와 크기
const SCREEN: Box = { x: 0, y: 33, w: 1728, h: 1084 };

describe('presenterFeatures', () => {
	test('탭이 아니라 따로 된 창(popup)을 청한다', () => {
		expect(parse(presenterFeatures({ x: 928, y: 33, w: 800, h: 652 }, SCREEN))).toHaveProperty('popup');
	});

	test('발표 화면 창이 오른쪽에 있으면 그 왼쪽 옆에 겹치지 않게 둔다', () => {
		const opener = { x: 928, y: 33, w: 800, h: 652 };
		const box = boxOf(presenterFeatures(opener, SCREEN));
		expect(box).toEqual({ x: 128, y: 33, w: 800, h: 600 });
		expect(overlaps(box, opener)).toBe(false);
		expect(inside(box, SCREEN)).toBe(true);
	});

	test('발표 화면 창이 왼쪽에 있으면 그 오른쪽 옆에 둔다', () => {
		const opener = { x: 0, y: 33, w: 800, h: 652 };
		const box = boxOf(presenterFeatures(opener, SCREEN));
		expect(box).toEqual({ x: 800, y: 33, w: 800, h: 600 });
		expect(overlaps(box, opener)).toBe(false);
	});

	test('옆에 남은 폭이 800 보다 좁으면 남은 폭만큼만 넓다', () => {
		const opener = { x: 0, y: 33, w: 1100, h: 700 };
		const box = boxOf(presenterFeatures(opener, SCREEN));
		expect(box).toEqual({ x: 1100, y: 33, w: 628, h: 600 });
		expect(overlaps(box, opener)).toBe(false);
		expect(inside(box, SCREEN)).toBe(true);
	});

	test('발표 화면 창이 화면을 다 차지하면 겹치더라도 화면 안의 왼쪽 끝에 최소 폭으로 둔다', () => {
		const box = boxOf(presenterFeatures({ x: 0, y: 33, w: 1728, h: 1084 }, SCREEN));
		expect(box).toEqual({ x: 0, y: 33, w: 480, h: 600 });
		expect(inside(box, SCREEN)).toBe(true);
	});

	test('화면이 600 보다 낮으면 화면 높이에 맞춘다', () => {
		const screen = { x: 0, y: 25, w: 1280, h: 500 };
		const box = boxOf(presenterFeatures({ x: 640, y: 25, w: 640, h: 500 }, screen));
		expect(box).toEqual({ x: 0, y: 25, w: 640, h: 500 });
	});

	test('두 번째 화면처럼 화면의 왼쪽 끝이 0 이 아니어도 그 화면 안에 둔다', () => {
		const screen = { x: 1728, y: 0, w: 1920, h: 1050 };
		const opener = { x: 1728 + 1120, y: 0, w: 800, h: 700 };
		const box = boxOf(presenterFeatures(opener, screen));
		expect(box).toEqual({ x: 1728 + 320, y: 0, w: 800, h: 600 });
		expect(inside(box, screen)).toBe(true);
		expect(overlaps(box, opener)).toBe(false);
	});
});
