import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { sceneMeta, type SceneDef } from '../../src/scene-kit/core.ts';
import { formatDeck, openDeckText } from '../../src/slices/deck-editing/index.server.ts';
import { openedDeckMediaUses } from '../../src/slices/deck-catalog/index.server.ts';
import { specimenDeck, specimenDiagram } from '../../src/slices/themes/index.server.ts';
import { expandDeck } from '../../src/slices/timeline/index.ts';

// 예제 내용과 내용 장면을 읽지 않는다. 기본 장면이 선언한 필드만으로 실제 파일 판독과 시간표 펴기를 통과해야 한다.
const definitions = import.meta.glob<SceneDef>('../../src/scenes/*/scene.ts', { eager: true, import: 'default' });
const scenes = { scenes: Object.values(definitions).map((definition) => sceneMeta(definition)) };
const image = 'media:' + createHash('sha256').update(specimenDiagram).digest('hex');

it.each([720, 800] as const)('견본 1280×%i의 여섯 구간을 여덟 정지 자리로 펴며 같은 구간의 쪽 번호가 같다', (height) => {
	const opened = openDeckText(specimenDeck(height, image), scenes);
	if (!opened.ok) throw new Error(JSON.stringify(opened.errors));
	expect(opened.warnings).toEqual([]);
	expect(openedDeckMediaUses(opened, scenes).map(({ ref }) => ref)).toEqual([image]);
	const { deck } = opened;
	expect(deck.segments.map((segment) => segment.scene)).toEqual(['title', 'two-column', 'big-number', 'chart', 'chart', 'free-layout']);
	const timeline = expandDeck(JSON.parse(formatDeck(deck)), scenes);
	if ('errors' in timeline) throw new Error(JSON.stringify(timeline.errors));
	expect(timeline.canvas).toEqual({ w: 1280, h: height });
	expect(timeline.stops.map(({ pageFrame }) => pageFrame?.page ?? null)).toEqual([null, 2, 3, 4, 5, 6, 6, 6]);
	expect(timeline.stops.slice(-3).map(({ progress }) => progress)).toEqual([0, 0.5, 1]);
	for (const stop of timeline.stops.slice(1)) {
		expect(stop.pageFrame?.source).toBeTruthy();
		expect(stop.pageFrame?.source).toBe(deck.segments[stop.segment]?.source);
	}
	const moved = expandDeck(JSON.parse(formatDeck({ ...deck, segments: deck.segments.toReversed() })), scenes);
	if ('errors' in moved) throw new Error(JSON.stringify(moved.errors));
	expect(moved.stops.map(({ pageFrame }) => pageFrame?.page ?? null)).toEqual([1, 1, 1, 2, 3, 4, 5, null]);
	expect(moved.stops[0]?.pageFrame?.source).toBe(deck.segments.at(-1)?.source);
});
