// 이어 가기의 짝: 장면이 이어 가기를 받아야 하고(continuable), 원본은 앞쪽의 가장 가까운 같은 part 구간이며, 장면 id 와
// 끝 진행도가 맞아야 짝이다.
import { describe, expect, it } from 'vitest';
import { expandDeck, type JsonValue, type SceneMetaListJson, type SegmentPlanJson } from './index.ts';

const meta = (id: string, kind: 'continuous' | 'slide', continuable = kind === 'continuous') => ({
	id,
	version: 1,
	name: id,
	kind,
	fields: {},
	anchors: [],
	beats: null,
	beatDur: 800,
	continuable,
	variantOf: null
});

const SCENES: SceneMetaListJson = {
	scenes: [
		meta('quote-card', 'slide'),
		meta('river-map', 'continuous'),
		meta('steps-path', 'continuous'),
		// 이어지는 장면이지만 이어 가기로 다시 들어오지 못한다
		meta('still-map', 'continuous', false)
	]
};

type Over = { range?: [number, number]; beats?: number[]; part?: string; continues?: boolean; scene?: string };

const segment = (id: string, o: Over) => ({
	id,
	scene: o.scene ?? 'river-map',
	sceneVersion: 1,
	seed: 7,
	props: {},
	beats: (o.beats ?? []).map((at) => ({ at })),
	...(o.range === undefined ? {} : { range: o.range }),
	...(o.continues === true ? { enter: { kind: 'continue' } } : {}),
	...(o.part === undefined ? {} : { part: o.part })
});

const slide = (id: string) => segment(id, { scene: 'quote-card' });

const plans = (...segments: JsonValue[]): SegmentPlanJson[] => {
	const result = expandDeck(
		{ v: 1, id: 'sample', title: '덱', canvas: { w: 1280, h: 720 }, theme: 'default', segments },
		SCENES
	);
	if ('errors' in result) throw new Error(`펴지 못했다: ${JSON.stringify(result.errors)}`);
	return result.segments;
};

const pairing = (list: SegmentPlanJson[]) => list.map((p) => [p.continueFrom, p.warnings.length]);

describe('이어 가기의 짝', () => {
	it('이어 가기의 원본은 앞쪽의 가장 가까운 같은 part 구간이다', () => {
		const list = plans(
			segment('first', { range: [0, 0.5], beats: [0.5], part: 'river' }),
			segment('other', { range: [0, 0.5], beats: [0.5], part: 'lake' }),
			slide('between'),
			segment('second', { range: [0.5, 1], beats: [1], part: 'river', continues: true })
		);
		expect(pairing(list)).toEqual([
			[null, 0],
			[null, 0],
			[null, 0],
			[0, 0]
		]);
	});

	it('장면 id 가 다르거나 원본 끝 진행도가 range[0] 과 다르면 continueFrom 은 null 이고 경고가 붙는다', () => {
		const otherScene = plans(
			segment('first', { range: [0, 0.5], beats: [0.5], part: 'river' }),
			segment('second', { scene: 'steps-path', range: [0.5, 1], beats: [1], part: 'river', continues: true })
		);
		expect(otherScene[1]?.continueFrom).toBeNull();
		expect(otherScene[1]?.warnings).toEqual([expect.stringContaining('"first"')]);
		expect(otherScene[1]?.warnings[0]).toContain('steps-path');

		const otherEnd = plans(
			segment('first', { range: [0, 0.5], beats: [0.25, 0.4], part: 'river' }),
			segment('second', { range: [0.5, 1], beats: [1], part: 'river', continues: true })
		);
		expect(otherEnd[1]?.continueFrom).toBeNull();
		expect(otherEnd[1]?.warnings).toEqual([expect.stringContaining('0.4')]);
		expect(otherEnd[1]?.warnings[0]).toContain('0.5');

		// 멈춤점이 없는 원본은 도착 화면(range[0])이 마지막 정지 자리다
		const noBeats = plans(
			segment('first', { range: [0.5, 0.5], part: 'river' }),
			segment('second', { range: [0.5, 1], beats: [1], part: 'river', continues: true })
		);
		expect(pairing(noBeats)).toEqual([
			[null, 0],
			[0, 0]
		]);
	});

	it('앞에 원본이 없는 이어 가기는 continueFrom 이 null 이다', () => {
		const list = plans(
			slide('opening'),
			segment('alone', { range: [0.5, 1], beats: [1], part: 'solo', continues: true }),
			segment('no-part', { range: [0.5, 1], beats: [1], continues: true }),
			// 뒤에 있는 같은 part 구간은 원본이 아니다
			segment('later', { range: [0, 0.5], beats: [0.5], part: 'solo' })
		);
		expect(list.map((p) => p.continueFrom)).toEqual([null, null, null, null]);
		expect(list[1]?.warnings).toHaveLength(1);
		expect(list[2]?.warnings).toHaveLength(1);
		// 앞에 같은 part 가 없는 것과 part 자체가 없는 것은 경고 글이 다르다
		expect(list[1]?.warnings[0]).toContain('"solo"');
		expect(list[2]?.warnings[0]).toContain('part 가 없어');
	});

	it('원본 후보가 여럿이면 가장 가까운 것 하나만 고른다', () => {
		const nearestMatches = plans(
			segment('a', { range: [0, 0.5], beats: [0.25], part: 'loop' }),
			segment('b', { range: [0, 0.5], beats: [0.5], part: 'loop' }),
			slide('between'),
			segment('c', { range: [0.5, 1], beats: [1], part: 'loop', continues: true })
		);
		expect(nearestMatches[3]?.continueFrom).toBe(1);
		expect(nearestMatches[3]?.warnings).toEqual([]);

		// 가장 가까운 후보가 맞지 않으면, 더 앞의 맞는 후보로 넘어가지 않는다
		const nearestFails = plans(
			segment('a', { range: [0, 0.5], beats: [0.5], part: 'loop' }),
			segment('b', { range: [0, 0.5], beats: [0.25], part: 'loop' }),
			segment('c', { range: [0.5, 1], beats: [1], part: 'loop', continues: true })
		);
		expect(nearestFails[2]?.continueFrom).toBeNull();
		expect(nearestFails[2]?.warnings).toEqual([expect.stringContaining('"b"')]);
	});

	it('장면 메타의 continuable 이 false 인 장면은 짝이 맞지 않고, 그 까닭을 다른 조건보다 먼저 말한다', () => {
		const list = plans(
			segment('first', { scene: 'still-map', range: [0, 0.5], beats: [0.5], part: 'still' }),
			segment('second', { scene: 'still-map', range: [0.5, 1], beats: [1], part: 'still', continues: true })
		);
		expect(pairing(list)).toEqual([
			[null, 0],
			[null, 1]
		]);
		expect(list[1]?.warnings[0]).toContain('still-map');
		expect(list[1]?.warnings[0]).toContain('continuable');
		// part 가 없어도, 앞에 원본이 없어도 이어 가기를 받지 않는다는 까닭 하나만 적는다
		const alone = plans(
			segment('no-part', { scene: 'still-map', range: [0.5, 1], beats: [1], continues: true }),
			segment('no-source', { scene: 'still-map', range: [0.5, 1], beats: [1], part: 'none', continues: true })
		);
		expect(alone.map((p) => p.warnings)).toEqual([[list[1]?.warnings[0]], [list[1]?.warnings[0]]]);
	});

	it('메타 목록에 없는 장면은 설계의 조건 셋으로만 본다', () => {
		const list = plans(
			segment('first', { scene: 'lost-map', range: [0, 0.5], beats: [0.5], part: 'lost' }),
			segment('second', { scene: 'lost-map', range: [0.5, 1], beats: [1], part: 'lost', continues: true })
		);
		expect(list.map((p) => p.sceneFound)).toEqual([false, false]);
		expect(pairing(list)).toEqual([
			[null, 0],
			[0, 0]
		]);
	});

	it('자르기로 들어오는 구간은 part 가 있어도 continueFrom 이 null 이고 경고가 없다', () => {
		const list = plans(
			segment('first', { range: [0, 0.5], beats: [0.5], part: 'river' }),
			segment('second', { range: [0.5, 1], beats: [1], part: 'river' })
		);
		expect(pairing(list)).toEqual([
			[null, 0],
			[null, 0]
		]);
	});
});
