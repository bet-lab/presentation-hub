import { describe, expect, it } from 'vitest';
import { migrateSegment } from './migrate.client.ts';
import type { JsonValue, SegmentPlanJson } from './ports.ts';

// 편 덱의 구간 하나를 장면 모듈의 판으로 옮긴다. 장면 모듈은 scene 만 가진 가짜다.

const segment = (sceneVersion: number, props: JsonValue = { title: '옛 제목', items: ['하나'] }): SegmentPlanJson => ({
	id: 'only',
	scene: 'card',
	sceneFound: true,
	sceneVersion,
	seed: 1,
	props,
	range: [0, 1],
	enter: { kind: 'cut', dur: 0, ease: 'ease-in-out', params: null },
	continueFrom: null,
	morphCandidates: [],
	warnings: []
});

/** props 의 title 을 heading 으로 옮기는 판 2 의 장면 */
const cardV2 = (calls: unknown[][] = []) => ({
	scene: {
		id: 'card',
		version: 2,
		migrate: (props: Record<string, unknown>, from: number) => {
			calls.push([props, from]);
			return { heading: props.title, items: props.items };
		}
	}
});

const withMigrate = (migrate: unknown) => ({ scene: { id: 'card', version: 2, migrate } });

describe('migrateSegment', () => {
	it('sceneVersion 이 낮으면 migrate 로 옮기고, migrate 가 없거나 던지면 error', () => {
		const calls: unknown[][] = [];
		expect(migrateSegment(cardV2(calls), segment(1))).toEqual({ props: { heading: '옛 제목', items: ['하나'] }, sceneVersion: 2 });
		// from 은 구간의 sceneVersion 이다
		expect(calls).toEqual([[{ title: '옛 제목', items: ['하나'] }, 1]]);

		const missing = migrateSegment({ scene: { id: 'card', version: 2 } }, segment(1));
		expect(missing).toEqual({ error: expect.stringMatching(/판\(2\).*판\(1\).*migrate.*없다/) });

		const thrown = migrateSegment(
			withMigrate(() => {
				throw new Error('칸 이름이 바뀌었다');
			}),
			segment(1)
		);
		expect(thrown).toEqual({ error: expect.stringMatching(/migrate.*던졌다.*칸 이름이 바뀌었다/) });
	});

	it('migrate 가 JSON 객체가 아닌 것을 돌려주면 error 다', () => {
		const cyclic: Record<string, unknown> = {};
		cyclic.self = cyclic;
		const results: unknown[] = [null, 'heading', 3, ['a'], { count: Number.NaN }, { at: new Date(0) }, { run: () => {} }, cyclic, undefined];
		for (const result of results) {
			expect(migrateSegment(withMigrate(() => result), segment(1)), String(result)).toEqual({
				error: expect.stringMatching(/migrate.*JSON 객체/)
			});
		}
	});

	it('판이 같으면 받은 props 와 판을 그대로 돌려주고 migrate 를 부르지 않는다', () => {
		const calls: unknown[][] = [];
		const given = segment(2);
		const result = migrateSegment(cardV2(calls), given);
		expect(result).toEqual({ props: given.props, sceneVersion: 2 });
		expect('props' in result && result.props).toBe(given.props);
		expect(calls).toEqual([]);
	});

	it('구간의 판이 장면보다 높으면 error 이고 글에 scene-version-newer 를 싣는다', () => {
		const calls: unknown[][] = [];
		const result = migrateSegment(cardV2(calls), segment(3));
		expect(result).toEqual({ error: expect.stringMatching(/scene-version-newer.*판\(3\).*판\(2\).*새것이다/) });
		expect(calls).toEqual([]);
	});

	it('migrate 가 인자를 고쳐도 받은 props 는 그대로다', () => {
		const props = { title: '옛 제목', items: ['하나'], nested: { depth: 1 } };
		const before = structuredClone(props);
		const given = segment(1, props);
		let seen: unknown = null;
		const result = migrateSegment(
			withMigrate((arg: Record<string, unknown>) => {
				seen = arg;
				arg.title = '고친 제목';
				const items = arg.items;
				if (Array.isArray(items)) items.push('둘');
				const nested = arg.nested;
				if (typeof nested === 'object' && nested !== null) Reflect.set(nested, 'depth', 9);
				return arg;
			}),
			given
		);
		// 저자의 migrate 는 복사본을 받는다. 받은 덱(편 결과)의 props 는 바뀌지 않는다
		expect(seen).not.toBe(props);
		expect(props).toEqual(before);
		expect(given.props).toBe(props);
		expect(result).toEqual({ props: { title: '고친 제목', items: ['하나', '둘'], nested: { depth: 9 } }, sceneVersion: 2 });
	});

	it('scene 이 객체가 아니거나 판이 1 이상의 정수가 아닌 모듈, 판이 맞지 않는 구간은 error 다', () => {
		for (const scene of [null, undefined, 'card', 2]) {
			expect(migrateSegment({ scene }, segment(1)), String(scene)).toEqual({ error: expect.stringContaining('장면 정의') });
		}
		for (const version of [undefined, '2', 0, 1.5, Number.NaN]) {
			expect(migrateSegment({ scene: { id: 'card', version } }, segment(1)), String(version)).toEqual({
				error: expect.stringContaining('장면의 판(version)')
			});
		}
		expect(migrateSegment(cardV2(), segment(0))).toEqual({ error: expect.stringContaining('구간의 sceneVersion(0)') });
	});
});
