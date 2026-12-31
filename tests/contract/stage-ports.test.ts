// 무대의 포트 계약. 무대(stage/ports.ts)는 timeline 을 import하지 않으므로 timeline 이 내고 받는 꼴을 따로 적는다.
// 배선(src/apps/player/main.ts)이 timeline 의 expandDeck·moveProgress·ease 를 그 포트로 넘긴다. 여기서 둘이 맞는지 본다:
// 함수가 포트 타입에 대입되고, 펴 놓은 덱(TimelineJson)과 장면 메타 목록의 타입이 두 방향으로 대입된다. 무대는 펴 놓은 덱을 받은
// 그대로 들고 있다가 moveProgress 에 넘기므로, 한 방향만 맞으면 그 넘김이 타입 오류가 된다.
// 값으로는 덱 모음(decks/accept/)의 덱마다, 무대가 deck 메시지의 덱과 장면 메타 목록을 JSON 으로 읽어 timeline 에 넘기고, timeline 이
// 편 덱을 무대의 읽기가 받는지 본다.
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { SceneAnchor, SceneInput } from '../../src/scene-kit/index.ts';
import {
	readExpanderInput,
	readPlan,
	type Ease,
	type ExpandDeck,
	type JsonValue as StageJsonValue,
	type MountedSceneModule,
	type MoveProgress,
	type SceneMetaListJson as StageSceneMetaListJson,
	type TimelineJson as StageTimelineJson,
	type TimelineRejectedJson as StageTimelineRejectedJson
} from '../../src/slices/stage/index.ts';
import {
	ease,
	expandDeck,
	moveProgress,
	type JsonValue,
	type SceneMetaListJson,
	type TimelineJson,
	type TimelineRejectedJson
} from '../../src/slices/timeline/index.ts';

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

// 두 쪽의 꼴이 서로 대입된다. 한쪽만 고치면 svelte-check 가 여기서 실패한다
const sameTimeline: Same<StageTimelineJson, TimelineJson> = true;
const sameRejected: Same<StageTimelineRejectedJson, TimelineRejectedJson> = true;
const sameMetas: Same<StageSceneMetaListJson, SceneMetaListJson> = true;
const sameJson: Same<StageJsonValue, JsonValue> = true;
// timeline 의 함수가 무대의 포트에 대입된다(배선이 하는 넘김)
const expandPort: ExpandDeck = expandDeck;
const progressPort: MoveProgress = moveProgress;
const easePort: Ease = ease;

const DECKS = fileURLToPath(new URL('./decks/', import.meta.url));

describe('무대의 포트 계약', () => {
	it('장면 입력은 일곱 값과 선택적인 글 강조이며 무대가 받은 장면에서만 선택적으로 앵커를 얻는다', () => {
		expectTypeOf<keyof SceneInput>().toEqualTypeOf<'progress' | 'time' | 'props' | 'phase' | 'mode' | 'seed' | 'canvas' | 'marks'>();
		expectTypeOf<MountedSceneModule['collectAnchor']>().toEqualTypeOf<((name: string) => SceneAnchor | null) | undefined>();
		expectTypeOf<SceneAnchor['draw']>().returns.toEqualTypeOf<undefined>();
	});

	it('무대와 timeline 이 적은 펴 놓은 덱, 거절, 장면 메타 목록, JSON 값의 타입이 같고, timeline 의 함수가 포트에 대입된다', () => {
		expect([sameTimeline, sameRejected, sameMetas, sameJson]).toEqual([true, true, true, true]);
		expect([expandPort, progressPort, easePort]).toEqual([expandDeck, moveProgress, ease]);
	});

	it('accept/ 의 덱마다 무대가 덱과 장면 메타를 읽어 timeline 에 넘기고, timeline 이 편 덱을 무대가 읽는다', async () => {
		// deck 메시지는 창 사이 메시지라 값이 한 번 복제되어 닿는다. 글로 읽은 값을 그대로 넘긴다
		const metas: unknown = JSON.parse(await readFile(join(DECKS, 'scenes.json'), 'utf8'));
		const names = (await readdir(join(DECKS, 'accept'))).filter((n) => n.endsWith('.json')).sort();
		expect(names.length).toBeGreaterThanOrEqual(9);
		for (const name of names) {
			const deck: unknown = JSON.parse(await readFile(join(DECKS, 'accept', name), 'utf8'));
			const input = readExpanderInput(deck, metas);
			if (!('deck' in input)) throw new Error(`${name}: 무대가 덱이나 장면 메타를 읽지 못했다: ${input.detail.text}`);
			// 받은 값을 고치거나 복사하지 않고 그대로 넘긴다
			expect(input.deck, name).toBe(deck);
			expect(input.scenes, name).toBe(metas);
			const timeline = expandPort(input.deck, input.scenes);
			if ('errors' in timeline) throw new Error(`${name}: ${JSON.stringify(timeline.errors)}`);
			const plan = readPlan(timeline);
			expect(plan, `${name}: ${'detail' in plan ? plan.detail.text : ''}`).not.toHaveProperty('detail');
			expect(plan, name).toMatchObject({ segments: { length: timeline.segments.length }, stops: { length: timeline.stops.length } });
		}
	});

	it('모핑의 선언 짝과 경고를 구간 계획에만 싣고, 무대는 후보 이름을 읽어 잘못된 목록을 거절한다', async () => {
		const deck: unknown = JSON.parse(await readFile(join(DECKS, 'accept', 'nine-stops.json'), 'utf8'));
		const metas: unknown = JSON.parse(await readFile(join(DECKS, 'scenes.json'), 'utf8'));
		const input = readExpanderInput(deck, metas);
		if (!('deck' in input)) throw new Error(input.detail.text);
		const unmatched = expandPort(input.deck, input.scenes);
		if ('errors' in unmatched) throw new Error(JSON.stringify(unmatched.errors));
		expect(unmatched.segments[1]).toMatchObject({ morphCandidates: [], warnings: [expect.stringContaining('모핑으로 이어지는 요소가 없어')] });
		expect(readPlan(unmatched)).not.toHaveProperty('detail');

		const scenes = input.scenes.scenes.map((scene) => scene.id === 'quote-card' ? { ...scene, anchors: ['quote', 'title'] } : scene);
		const timeline = expandPort(input.deck, { scenes });
		if ('errors' in timeline) throw new Error(JSON.stringify(timeline.errors));
		expect(timeline.segments[1]).toMatchObject({ morphCandidates: ['title'], warnings: [] });
		const plan = readPlan(timeline);
		if ('detail' in plan) throw new Error(plan.detail.text);
		expect(plan.segments[1]?.entrance.enter).toMatchObject({ candidates: [{ text: 'title' }] });
		for (const [index, names] of [[0, ['title']], [1, ['']], [1, ['title', 'title']], [2, ['title']]] as const) {
			const segments = timeline.segments.map((s, i) => i === index ? { ...s, morphCandidates: names } : s);
			expect(readPlan({ ...timeline, segments })).toMatchObject({
				detail: { text: expect.stringContaining(`segments.${index}.morphCandidates`) }
			});
		}
	});

	it('timeline 이 쪽 틀을 실어 편 덱(page-frame)을 무대가 읽고, 쪽 틀 값이 이 계약에서 벗어나면 그 정지 자리를 짚어 거절한다', async () => {
		const metas: unknown = JSON.parse(await readFile(join(DECKS, 'scenes.json'), 'utf8'));
		const deck: unknown = JSON.parse(await readFile(join(DECKS, 'accept', 'page-frame.json'), 'utf8'));
		const input = readExpanderInput(deck, metas);
		if (!('deck' in input)) throw new Error(input.detail.text);
		const timeline = expandPort(input.deck, input.scenes);
		if ('errors' in timeline) throw new Error(JSON.stringify(timeline.errors));
		// 이 덱은 쪽 틀이 있는 정지 자리와 없는 정지 자리를 모두 가진다
		expect(timeline.stops.map((stop) => stop.pageFrame?.page ?? null)).toEqual([null, 2, 2, 2, 3]);
		expect(readPlan(timeline)).not.toHaveProperty('detail');
		// 쪽 번호는 1부터이고 출처 줄은 비지 않은 글이나 null 이다
		for (const pageFrame of [{ page: 0, source: null }, { page: 2, source: '' }]) {
			const broken = { ...timeline, stops: timeline.stops.map((stop, i) => (i === 1 ? { ...stop, pageFrame } : stop)) };
			expect(readPlan(broken), JSON.stringify(pageFrame)).toMatchObject({ detail: { text: expect.stringContaining('stops.1.pageFrame') } });
		}
	});

	it('덧씌운 값은 적은 덱에만 실리고, 무대는 덱 판독기가 거절하는 값을 똑같이 거절한다', async () => {
		const metas: unknown = JSON.parse(await readFile(join(DECKS, 'scenes.json'), 'utf8'));
		const expanded = async (id: string) => {
			const input = readExpanderInput(JSON.parse(await readFile(join(DECKS, 'accept', `${id}.json`), 'utf8')), metas);
			if (!('deck' in input)) throw new Error(input.detail.text);
			const timeline = expandPort(input.deck, input.scenes);
			if ('errors' in timeline) throw new Error(JSON.stringify(timeline.errors));
			return { timeline, deck: input.deck };
		};
		const plain = (await expanded('nine-stops')).timeline;
		expect(plain).not.toHaveProperty('type');
		for (const segment of plain.segments) expect(Object.keys(segment)).not.toEqual(expect.arrayContaining(['canvas']));
		for (const segment of plain.segments) expect(Object.keys(segment)).not.toEqual(expect.arrayContaining(['adjust']));

		const { timeline, deck } = await expanded('overlay-values');
		expect(timeline).toMatchObject({ type: JSON.parse(JSON.stringify(deck)).type });
		const plan = readPlan(timeline);
		if ('detail' in plan) throw new Error(plan.detail.text);
		expect(plan.typography).toMatchObject({ scale: { value: 1.1 }, title: { font: { text: 'heading' }, weight: { value: 700 } } });
		// 만든 모양을 그대로 두는 구간만 제 비율을 갖는다
		expect(plan.segments.map((segment) => segment.kept?.height ?? null)).toEqual([720, null, null]);
		expect(plan.segments.map((segment) => segment.adjust.length)).toEqual([7, 1, 0]);

		const rejected = (await readdir(join(DECKS, 'reject'))).filter((name) => /^deck-shape--(?:type|segment-canvas|adjust)-/.test(name));
		expect(rejected.length).toBeGreaterThan(30);
		for (const name of rejected) {
			const broken = JSON.parse(await readFile(join(DECKS, 'reject', name), 'utf8'));
			const [first, ...rest] = timeline.segments;
			if (!first) throw new Error('구간이 없다');
			const { canvas, adjust } = broken.segments[0];
			const at = canvas !== undefined ? 'segments.0.canvas' : adjust !== undefined ? 'segments.0.adjust' : 'type';
			const sent = at === 'type'
				? { ...timeline, type: broken.type }
				: { ...timeline, segments: [{ ...first, ...(canvas === undefined ? { adjust } : { canvas }) }, ...rest] };
			expect(readPlan(sent), name).toMatchObject({ detail: { text: `펴 놓은 덱의 값이 맞지 않다: ${at}` } });
		}
	});
});
