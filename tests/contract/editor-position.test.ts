// 무대는 덱 전체 정지 자리를, 편집 주소는 구간 id와 그 안의 번호를 쓴다. 진행도 사이 값은 오른쪽 자리에 대응한다.
import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { openDeckText, type EditorPosition, type SceneMetaListJson } from '../../src/slices/deck-editing/index.ts';
import { positionOf, targetIn } from '../../src/slices/deck-editing/editor-position.client.ts';
import { expandDeck } from '../../src/slices/timeline/index.ts';

const scenes: SceneMetaListJson = JSON.parse(await readFile(new URL('./decks/scenes.json', import.meta.url), 'utf8'));

it.each(['nine-stops', 'no-segments', 'three-parts', 'unknown-scene', 'tall-canvas'])(
	'%s의 편집 주소는 무대의 구간별 도착과 멈춤점에 하나씩 대응한다',
	async (id) => {
		const text = await readFile(new URL('./decks/accept/' + id + '.json', import.meta.url), 'utf8');
		const opened = openDeckText({ id, text }, scenes);
		if (!opened.ok) throw new Error(JSON.stringify(opened.errors));
		const { deck } = opened;
		const timeline = expandDeck(JSON.parse(text), scenes);
		if ('errors' in timeline) throw new Error(JSON.stringify(timeline.errors));
		const addresses: EditorPosition[] = [];
		for (const [index, row] of timeline.segments.entries()) {
			const stops = timeline.stops.filter((stop) => stop.segment === index);
			for (const [beat, stop] of stops.entries()) {
				const position = { segment: row.id, beat };
				expect(targetIn(deck, position)).toEqual(position);
				expect(positionOf(deck, { segment: row.id, progress: stop.progress })).toEqual(position);
				if (beat > 0) {
					const between = (stops[beat - 1].progress + stop.progress) / 2;
					expect(positionOf(deck, { segment: row.id, progress: between })).toEqual(position);
				}
				addresses.push(position);
			}
			expect(positionOf(deck, { segment: row.id, t: 0.5 })).toEqual({ segment: row.id, beat: 0 });
		}
		expect(addresses).toHaveLength(timeline.stops.length);
		expect(targetIn(deck, null)).toEqual(addresses[0] ?? null);
	}
);
