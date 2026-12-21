// 장면 판 옮기기의 길 전체. 덱의 구간은 장면 판 1 로 만들었고 장면은 판 2 다. timeline 이 덱을 펴고, stage 의 migrateSegment 가 편
// 구간을 장면 판으로 옮기고, deck-catalog 의 replaceSegmentProps·formatDeck 이 그 결과를 덱 글로 쓴다. 덱을 실제 파일에 쓰는 일은
// 덱 저장의 몫이라 여기서는 글까지만 본다. 장면은 이 시험 안에서 defineScene 으로 짓는다(장면 청크 없이 scene 만 넘긴다).
import { defineScene, sceneMeta, text } from '@presentation-hub/scene-kit/core';
import { describe, expect, it } from 'vitest';
import { formatDeck, replaceSegmentProps } from '../../src/slices/deck-editing/index.server.ts';
import type { DeckJson } from '../../src/slices/deck-catalog/index.server.ts';
import { migrateSegment } from '../../src/slices/stage/index.ts';
import { expandDeck } from '../../src/slices/timeline/index.ts';

/** 판 2 의 장면. 판 1 의 title 칸을 heading 으로 바꿨고, 판 1 의 props 를 옮기는 함수를 둔다 */
const card = defineScene({
	id: 'card',
	version: 2,
	name: '카드',
	kind: 'slide',
	props: { heading: text({ label: '제목' }), caption: text({ label: '설명' }) },
	migrate: (props, from) => (from === 1 ? { heading: props.title, caption: props.caption } : props)
});

const deck: DeckJson = {
	v: 1,
	id: 'migrate',
	title: '판 옮기기',
	canvas: { w: 1280, h: 720 },
	theme: 'default',
	segments: [
		{ id: 'old', scene: 'card', sceneVersion: 1, seed: 7, props: { title: '옛 제목', caption: '그대로 남는 설명' }, beats: [] },
		{ id: 'new', scene: 'card', sceneVersion: 2, seed: 8, props: { heading: '새 제목', caption: '' }, beats: [] }
	]
};

describe('장면 판 옮기기', () => {
	it('sceneVersion 이 낮은 구간을 migrateSegment 로 옮겨 replaceSegmentProps·formatDeck 으로 쓰면 새 sceneVersion 과 옮긴 props 가 된다', () => {
		const before = structuredClone(deck);
		const timeline = expandDeck(JSON.parse(JSON.stringify(deck)), { scenes: [sceneMeta(card)] });
		if ('errors' in timeline) throw new Error(`덱을 펴지 못했다: ${JSON.stringify(timeline.errors)}`);
		const planned = timeline.segments[0];
		if (planned === undefined) throw new Error('편 덱에 구간 0 이 없다');
		expect(planned.sceneVersion).toBe(1);

		const migrated = migrateSegment({ scene: card }, planned);
		if ('error' in migrated) throw new Error(migrated.error);
		expect(migrated).toEqual({ props: { heading: '옛 제목', caption: '그대로 남는 설명' }, sceneVersion: 2 });

		const written = JSON.parse(formatDeck(replaceSegmentProps(deck, 0, migrated)));
		expect(written.segments[0]).toEqual({
			id: 'old',
			scene: 'card',
			sceneVersion: 2,
			seed: 7,
			props: { heading: '옛 제목', caption: '그대로 남는 설명' },
			beats: []
		});
		// 다른 구간과 받은 덱은 그대로다
		expect(written.segments[1]).toEqual(deck.segments[1]);
		expect(deck).toEqual(before);

		// 판이 같은 구간은 옮기지 않고 그대로다
		const same = timeline.segments[1];
		if (same === undefined) throw new Error('편 덱에 구간 1 이 없다');
		expect(migrateSegment({ scene: card }, same)).toEqual({ props: deck.segments[1]?.props, sceneVersion: 2 });
	});
});
