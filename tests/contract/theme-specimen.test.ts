import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { sceneMeta, type SceneDef } from '../../src/scene-kit/core.ts';
import { formatDeck, openDeckText } from '../../src/slices/deck-editing/index.server.ts';
import { openedDeckMediaUses } from '../../src/slices/deck-catalog/index.server.ts';
import { SPECIMEN_LAYOUTS, specimenDeck, specimenPictures } from '../../src/slices/themes/index.server.ts';
import { expandDeck } from '../../src/slices/timeline/index.ts';

// 예제 내용과 내용 장면을 읽지 않는다. 기본 장면이 선언한 필드만으로 실제 파일 판독과 시간표 펴기를 통과해야 한다.
const definitions = import.meta.glob<SceneDef>('../../src/scenes/*/scene.ts', { eager: true, import: 'default' });
const scenes = { scenes: Object.values(definitions).map((definition) => sceneMeta(definition)) };
const ref = (picture: string) => 'media:' + createHash('sha256').update(picture).digest('hex');
const refs = {
	joined: ref(specimenPictures.joined), growth: ref(specimenPictures.growth), triangle: ref(specimenPictures.triangle),
	square: ref(specimenPictures.square), rectangle: ref(specimenPictures.rectangle)
};

it.each([[720, 'ko'], [800, 'ko'], [720, 'en'], [800, 'en']] as const)('견본 1280×%i %s 의 레이아웃 열한 장을 열네 정지 자리로 펴며 같은 장의 쪽 번호가 같다', (height, language) => {
	const opened = openDeckText(specimenDeck(height, refs, language), scenes);
	if (!opened.ok) throw new Error(JSON.stringify(opened.errors));
	expect(opened.warnings).toEqual([]);
	expect(openedDeckMediaUses(opened, scenes).map(({ ref }) => ref)).toEqual([refs.joined, refs.growth, refs.triangle, refs.square, refs.rectangle]);
	const { deck } = opened;
	// 화면이 적는 템플릿 이름은 덱에 슬라이드를 추가할 때 고르는 이름과 같다.
	expect(deck.segments.map(({ id }) => id)).toEqual(SPECIMEN_LAYOUTS.map(({ id }) => id));
	const names = new Map(Object.values(definitions).map((definition) => [definition.id, definition.name]));
	for (const [index, { template, scene: insertable }] of SPECIMEN_LAYOUTS.entries()) {
		const scene = deck.segments[index]?.scene ?? '';
		expect(insertable).toBe(template === null ? null : scene);
		if (template === null) expect(scene).toBe('free-layout');
		else expect(names.get(scene)).toBe(template);
	}
	const timeline = expandDeck(JSON.parse(formatDeck(deck)), scenes);
	if ('errors' in timeline) throw new Error(JSON.stringify(timeline.errors));
	expect(timeline.canvas).toEqual({ w: 1280, h: height });
	expect(timeline.stops.map(({ pageFrame }) => pageFrame?.page ?? null)).toEqual([null, 2, 3, 4, 5, 6, 6, 6, 7, 8, 9, 10, 11, 11]);
	expect(timeline.stops.slice(5, 8).map(({ progress }) => progress)).toEqual([0, 0.5, 1]);
	for (const stop of timeline.stops.slice(1)) {
		expect(stop.pageFrame?.source).toBeTruthy();
		expect(stop.pageFrame?.source).toBe(deck.segments[stop.segment]?.source);
	}
	const moved = expandDeck(JSON.parse(formatDeck({ ...deck, segments: deck.segments.toReversed() })), scenes);
	if ('errors' in moved) throw new Error(JSON.stringify(moved.errors));
	expect(moved.stops.map(({ pageFrame }) => pageFrame?.page ?? null)).toEqual([1, 1, 2, 3, 4, 5, 6, 6, 6, 7, 8, 9, 10, null]);
	expect(moved.stops[0]?.pageFrame?.source).toBe(deck.segments.at(-1)?.source);
});
