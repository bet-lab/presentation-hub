import { describe, expect, it } from 'vitest';
import type { SegmentJson } from './format.wire.ts';
import { slideList } from './slide-list.client.ts';
import { builtGeneration, decksChanged, readAccess, readSlideList } from './slide-list.wire.ts';

describe('서버의 알림', () => {
	it('성공한 빌드의 세대만 읽는다', () => {
		expect(builtGeneration('{"ok":true,"generation":"0123456789abcdef"}')).toBe('0123456789abcdef');
		for (const text of ['{"ok":false,"generation":"0123456789abcdef"}', '{"ok":true}', '깨진 글', '']) expect(builtGeneration(text)).toBeNull();
	});

	it('덱이 바뀐 알림만 새로 읽게 하고, 이미 알린 것을 커밋했다는 알림은 지나친다', () => {
		expect(decksChanged('{"revision":"7"}')).toBe(true);
		for (const text of ['{"revision":"7","saved":{"id":"talk"}}', '{}', '깨진 글']) expect(decksChanged(text)).toBe(false);
	});

	it('쓰기 권한의 꼴이 틀리면 모르는 것으로 둔다', () => {
		expect(readAccess({ writable: true, held: false, more: 1 })).toEqual({ writable: true, held: false });
		for (const raw of [{ writable: 'yes', held: false }, { writable: true }, null]) expect(readAccess(raw)).toBeNull();
	});
});

it('굵게 표시의 별표는 제목과 본문에 싣지 않는다. 짝이 없는 별표는 글자다', () => {
	const segment: SegmentJson = { id: 'a', scene: 'board', sceneVersion: 1, seed: 0, props: { title: '**두 배** 빠른 보정', body: '2 ** 3' }, beats: [] };
	const fields = { title: { kind: 'text' as const, label: '제목', description: null }, body: { kind: 'text' as const, label: '본문', description: null } };
	const [{ slides: [slide] }] = slideList({
		generation: 'g', times: new Map(),
		scenes: { scenes: [{ id: 'board', version: 1, name: '판', kind: 'slide', anchors: [], beats: null, beatDur: 500, continuable: false, variantOf: null, fields }] },
		decks: [{ id: 'one', opened: { ok: true, warnings: [], deck: { v: 1, id: 'one', title: '하나', canvas: { w: 1280, h: 720 }, theme: 'default', segments: [segment] } } }]
	}).decks;
	expect(slide.title).toBe('두 배 빠른 보정');
	expect(slide.texts).toContain('2 ** 3');
	expect(slide.texts.join('')).not.toContain('**두');
});

it('슬라이드 보기의 여기부터도 원본에서 제외한 장을 구별한다', () => {
	const one: SegmentJson = { id: 'a', scene: 'title', sceneVersion: 1, seed: 0, props: { title: '첫째' }, beats: [] };
	const segments = [{ ...one, skip: true as const }, { ...one, id: 'b' }];
	const list = slideList({
		generation: 'g', times: new Map(), scenes: { scenes: [] },
		decks: [{ id: 'one', opened: { ok: true, warnings: [], deck: { v: 1, id: 'one', title: '하나', canvas: { w: 1280, h: 720 }, theme: 'default', segments } } }]
	});
	const slides = readSlideList(list)?.decks[0].slides;
	expect(slides?.[0]).toHaveProperty('skip', true);
	expect(slides?.[1]).not.toHaveProperty('skip');
});

it('부분 강조를 그리는 칸은 목록 제목과 본문에 별표와 HTML 기호까지 그대로 담는다', () => {
	const title = '<b>발표</b> **15분**';
	const segment: SegmentJson = {
		id: 'a', scene: 'title', sceneVersion: 1, seed: 0, props: { title }, beats: [],
		marks: [{ at: '/title', text: '15분', accent: true }]
	};
	const fields = { title: { kind: 'text', label: '제목', description: null, emphasis: true } } as const;
	const [{ slides: [slide] }] = slideList({
		generation: 'g', times: new Map(),
		scenes: { scenes: [{ id: 'title', version: 1, name: '제목', kind: 'slide', anchors: [], beats: null, beatDur: 500, continuable: false, variantOf: null, fields }] },
		decks: [{ id: 'one', opened: { ok: true, warnings: [], deck: { v: 1, id: 'one', title: '하나', canvas: { w: 1280, h: 720 }, theme: 'default', segments: [segment] } } }]
	}).decks;
	expect(slide.title).toBe(title);
	expect(slide.texts).toEqual([title]);
});
