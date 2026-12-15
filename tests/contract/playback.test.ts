// 재생의 계약. playback 은 stage 와 timeline 을 import하지 않으므로 무대가 그리는 프레임의 꼴(stage/ports.ts 의 FrameJson)과
// timeline 이 편 덱(TimelineJson)에서 읽는 칸을 따로 적는다. 여기서 둘이 맞는지 본다: 프레임의 꼴이 두 방향으로 대입되고,
// 펴 놓은 덱이 initialPlayback 이 받는 넓은 JSON 에 대입된다. 값으로는 덱 모음(decks/accept/)의 덱마다 timeline 이 편 덱을
// 재생이 받아 다음으로 끝까지 가며, 정지 자리마다 한 번씩 차례로 도착하고 그 사이의 프레임을 timeline 의 진행도 함수가 받는지 본다.
// 무대가 넘기는 키(PLAYER_KEYS)를 재생이 모두 사건으로 읽는지도 본다.
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
	initialPlayback,
	keyCommand,
	stepPlayback,
	type FrameJson,
	type PlaybackEventJson,
	type PlaybackJson
} from '../../src/slices/playback/index.ts';
import {
	PLAYER_KEYS,
	type FrameJson as StageFrameJson,
	type TimelineJson as StageTimelineJson
} from '../../src/slices/stage/index.ts';
import {
	expandDeck,
	moveProgress,
	type JsonValue,
	type SceneMetaListJson,
	type TimelineJson
} from '../../src/slices/timeline/index.ts';

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Assignable<A, B> = [A] extends [B] ? true : false;

// 무대와 재생이 적은 프레임의 꼴이 같다. 한쪽만 고치면 svelte-check 가 여기서 실패한다
const sameFrame: Same<StageFrameJson, FrameJson> = true;
// timeline 이 편 덱과 무대가 들고 있는 덱이 initialPlayback 에 넘어간다(배선이 하는 넘김)
const timelineIn: Assignable<TimelineJson, Parameters<typeof initialPlayback>[0]> = true;
const stageTimelineIn: Assignable<StageTimelineJson, Parameters<typeof initialPlayback>[0]> = true;
// 무대는 받은 상태를 그대로 다음 stepPlayback 에 넘긴다
const stateBack: Assignable<PlaybackJson, Parameters<typeof stepPlayback>[0]> = true;

const DECKS = fileURLToPath(new URL('./decks/', import.meta.url));

/**
 * 무대처럼 재생을 돈다. 효과의 settle 에는 곧바로 ready 를 돌려주고, 도착한 정지 자리와 그린 프레임을 모은다.
 * 자동 진행 대기는 걸지 않는다(다음을 직접 누른다).
 */
const runner = (timeline: TimelineJson) => {
	let state: PlaybackJson = initialPlayback(timeline, 0, 0);
	const arrived: number[] = [];
	const frames: FrameJson[] = [];
	const send = (event: PlaybackEventJson): number => {
		const result = stepPlayback(state, event);
		state = result.state;
		for (const effect of result.effects) {
			if ('frame' in effect) frames.push(effect.frame);
			if ('arrived' in effect) arrived.push(effect.arrived);
			if ('settle' in effect) send({ settled: effect.settle, result: 'ready' });
		}
		return result.effects.length;
	};
	return { send, arrived, frames };
};

describe('재생의 계약', () => {
	it('무대와 재생이 적은 프레임의 꼴이 같고, 펴 놓은 덱과 재생의 상태가 재생의 함수에 넘어간다', () => {
		expect([sameFrame, timelineIn, stageTimelineIn, stateBack]).toEqual([true, true, true, true]);
	});

	it('accept/ 의 덱마다 timeline 이 편 덱을 재생이 받아, 다음으로 끝까지 가며 정지 자리마다 한 번씩 차례로 도착한다', async () => {
		const metas: SceneMetaListJson = JSON.parse(await readFile(join(DECKS, 'scenes.json'), 'utf8'));
		const names = (await readdir(join(DECKS, 'accept'))).filter((n) => n.endsWith('.json')).sort();
		expect(names.length).toBeGreaterThanOrEqual(9);
		let walked = 0;
		for (const name of names) {
			const deck: JsonValue = JSON.parse(await readFile(join(DECKS, 'accept', name), 'utf8'));
			const timeline = expandDeck(deck, metas);
			if ('errors' in timeline) throw new Error(`${name}: ${JSON.stringify(timeline.errors)}`);
			const count = timeline.stops.length;
			const p = runner(timeline);
			p.send({ seek: 0 });
			let now = 0;
			for (let stop = 1; stop < count; stop += 1) {
				p.send({ next: true });
				// 가장 긴 이동도 끝나도록 틱을 넣는다. 도착하면 멈춘다
				for (let i = 0; i < 1000 && p.arrived.at(-1) !== stop; i += 1) {
					now += 50;
					p.send({ tick: now });
				}
			}
			const expected = Array.from({ length: count }, (_, i) => i);
			expect(p.arrived, name).toEqual(expected);
			// 마지막 자리에서 다음은 효과가 없다
			expect(p.send({ next: true }), name).toBe(0);
			for (const frame of p.frames) {
				const progress = moveProgress(timeline, frame.stop, frame.t);
				expect(progress, `${name}: ${JSON.stringify(frame)}`).toBeGreaterThanOrEqual(0);
				expect(progress, `${name}: ${JSON.stringify(frame)}`).toBeLessThanOrEqual(1);
				expect(Number.isFinite(frame.time), `${name}: ${JSON.stringify(frame)}`).toBe(true);
			}
			if (count > 1) walked += 1;
		}
		expect(walked).toBeGreaterThanOrEqual(5);
	});

	it('무대가 받는 키(PLAYER_KEYS)마다 keyCommand 가 사건을 돌려주고, 목록 밖의 키에는 null 이다', () => {
		const others = ['KeyA', 'KeyN', 'Enter', 'Escape', 'Tab', 'Backspace', 'ShiftLeft', 'Digit1', 'F5', 'NumpadEnter', ''];
		for (const code of PLAYER_KEYS) expect(keyCommand({ code, repeat: false }), code).not.toBeNull();
		for (const code of others) expect(keyCommand({ code, repeat: false }), code).toBeNull();
		// 사건을 돌려주는 키가 무대의 목록과 꼭 같다
		const accepted = [...PLAYER_KEYS, ...others].filter((code) => keyCommand({ code, repeat: false }) !== null);
		expect(accepted.sort()).toEqual([...PLAYER_KEYS].sort());
	});
});
