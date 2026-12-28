// 편집기가 그리던 무대에서 슬라이드 하나를 발표처럼 이어서 보인다. 어디서 시작해 어디서 끝나고 자리마다 얼마나 머무는지와, 그동안
// 편집기에는 지금 자리와 끝난 자리만 답하는 것을 본다.
import { describe, expect, it } from 'vitest';
import { deckMessage, fakePlayback, GEN, lastInput, passFrames, PLAN, start } from './deck-player-harness.client.ts';
import { Detail } from './deck.values.ts';
import { readHubMessage } from './message.wire.ts';
import type { MoveProgress, TimelineJson } from './ports.ts';
import { courseOf, placeAt, restAt, type PreviewCourse } from './preview-run.client.ts';
import { PreviewPlay } from './preview.model.ts';

const generation = GEN.slice(3);
/** s1은 도착, 0.5, 1에 서고 s2는 도착에만 선다. */
const timeline: TimelineJson = {
	...PLAN,
	stops: [
		PLAN.stops[0], PLAN.stops[1],
		{ ...PLAN.stops[1], progress: 1, at: 2, dur: 400 },
		{ ...PLAN.stops[2], progress: 0, dur: 600 }
	]
};
/** 앞 자리의 진행도에서 고르게 간다. */
const even: MoveProgress = ({ stops }, to, t) => {
	const from = stops[to - 1]?.segment === stops[to].segment ? stops[to - 1].progress : stops[to].progress;
	return from + (stops[to].progress - from) * t;
};
function ask(segment: string, from: number | null, until: 'arrival' | 'end' = 'end') {
	const read = readHubMessage(
		{ type: 'preview-play', generation, document: 'f'.repeat(32), seq: 3, load: 2, segment, from, until },
		`http://hub.test/g/${generation}/player.html`
	);
	if (!(read instanceof PreviewPlay)) throw new Error('재생 요청이 아니다');
	return read;
}
function course(segment: string, from: number | null, until?: 'arrival' | 'end', on = timeline): PreviewCourse {
	const read = courseOf(on, ask(segment, from, until), even);
	if (read instanceof Detail) throw new Error(read.text);
	return read;
}

describe('재생이 지날 자리', () => {
	it('처음부터면 앞 슬라이드의 마지막 자리에서, 앞이 없으면 도착에서 시작한다', () => {
		expect(course('s2', null)).toMatchObject({ first: 3, start: 2, last: 3, lead: 400, ahead: 0 });
		expect(course('s1', null)).toMatchObject({ first: 0, start: 0, last: 2, lead: 1800, ahead: 0 });
		expect(course('s2', null, 'arrival')).toMatchObject({ start: 2, last: 3 });
	});

	it('가운데서 시작하면 지난 만큼을 앞세우고, 멈춤 지점 위면 그 자리에서 바로 떠난다', () => {
		const middle = course('s1', 0.125);
		expect(middle).toMatchObject({ start: 0, last: 2, lead: 0 });
		expect(middle.ahead).toBeCloseTo(200, 2);
		expect(course('s1', 0.75).ahead).toBeCloseTo(200, 2);
		expect(course('s1', 0.5)).toMatchObject({ start: 1, ahead: 0, lead: 0 });
		expect(course('s1', 0)).toMatchObject({ start: 0, ahead: 0, lead: 0 });
		expect(course('s1', 1)).toMatchObject({ start: 2, last: 2, ahead: 0 });
	});

	it('움직이지 않고 바뀌는 자리로 가는 길은 앞세울 시간이 없다', () => {
		const sudden = { ...timeline, stops: timeline.stops.map((stop) => ({ ...stop, dur: 0 })) };
		expect(course('s1', 0.25, 'end', sudden)).toMatchObject({ start: 0, ahead: 0 });
	});

	it('덱에 없는 슬라이드, 범위 밖의 진행도와 첫 슬라이드의 전환은 까닭을 준다', () => {
		const short: TimelineJson = { ...timeline, segments: timeline.segments.map((segment) => ({ ...segment, range: [0, 0.6] })) };
		const reasons = [courseOf(timeline, ask('gone', null), even), courseOf(short, ask('s1', 0.7), even), courseOf(timeline, ask('s1', null, 'arrival'), even)];
		expect(reasons.map((reason) => reason instanceof Detail && reason.text)).toEqual([
			'선택한 슬라이드가 덱에 없다', '선택한 진행도가 슬라이드 밖이다', '첫 슬라이드 앞에는 전환이 없다'
		]);
	});
});

describe('자리마다 머무는 시간', () => {
	const rests = (path: PreviewCourse, on = timeline) =>
		on.stops.flatMap((_, at) => (at >= path.start && at <= path.last ? [restAt(on, path, at)] : []));

	it('앞 슬라이드와 멈춤 지점에는 짧게, 도착에는 움직임이 자리 잡을 만큼, 도착이 끝이면 더 오래 머문다', () => {
		expect(rests(course('s1', null))).toEqual([1800, 900, 900]);
		expect(rests(course('s2', null))).toEqual([400, 3000]);
		expect(rests(course('s1', 0.125))).toEqual([0, 900, 900]);
		const swapped = { ...timeline, stops: timeline.stops.map((stop, at) => ({ ...stop, segment: at === 0 ? 0 : 1 })) };
		expect(rests(course('s2', null, 'end', swapped), swapped)).toEqual([400, 1800, 900, 900]);
	});

	it('중간 지점에서 시작해도 자동 넘김을 기다리고, 마지막 지점은 다음 슬라이드로 넘어가지 않는다', () => {
		const auto = { ...timeline, stops: timeline.stops.map((stop) => ({ ...stop, autoAfter: 5000 })) };
		expect(rests(course('s1', null), auto)).toEqual([1800, null, 900]);
		expect(rests(course('s1', 0.5, 'end', auto), auto)).toEqual([null, 900]);
	});
});

it('그린 프레임을 편집기의 자리로 적는다', () => {
	const path = course('s2', null);
	const frame = { move: 1, time: 0, transition: null };
	expect(placeAt(timeline, path, { ...frame, stop: 2, t: 1 }, even)).toEqual({ segment: 's2', t: 0 });
	expect(placeAt(timeline, path, { ...frame, stop: 3, t: 0.3, transition: { from: 0, t: 0.3 } }, even)).toEqual({ segment: 's2', t: 0.3 });
	expect(placeAt(timeline, path, { ...frame, stop: 3, t: 1 }, even)).toEqual({ segment: 's2', beat: 0 });
	expect(placeAt(timeline, course('s1', null), { ...frame, stop: 1, t: 0.5 }, even)).toEqual({ segment: 's1', progress: 0.25 });
	expect(placeAt(timeline, course('s1', null), { ...frame, stop: 2, t: 1 }, even)).toEqual({ segment: 's1', beat: 2 });
});

/** 편집기가 받은 답 하나의 칸들. */
const isReply = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/** 덱을 올리고 target을 그린 뒤의 무대. s1 안의 이동은 800ms, s2로 넘어가는 이동은 600ms다. */
async function shown(target: Record<string, unknown>, stops: TimelineJson['stops'] = PLAN.stops) {
	const h = start({
		heldFrames: true, playback: fakePlayback({ flowing: true }), moveProgress: even,
		expandDeck: () => ({ ...PLAN, stops: stops.map((stop, at) => (at === 2 ? { ...stop, dur: 600 } : stop)) })
	});
	h.send({ type: 'preview-connect', generation, seq: 1 });
	const stamp = { document: h.replies.filter(isReply).at(-1)?.document, generation, load: 2 };
	h.send({ type: 'preview', ...stamp, seq: 2, input: deckMessage(2), target });
	await passFrames(h);
	expect(h.replies.at(-1)).toMatchObject({ type: 'preview-drawn', seq: 2 });
	const count = h.replies.length;
	const said = () => h.replies.slice(count).filter(isReply);
	return {
		...h, stamp, said,
		play: (seq: number, segment: string, from: number | null, until = 'end') => h.send({ type: 'preview-play', ...stamp, seq, segment, from, until }),
		draw: (seq: number, next: Record<string, unknown>) => h.send({ type: 'preview', ...stamp, seq, target: next }),
		places: () => said().filter(({ type }) => type === 'preview-playing').map(({ place }) => place),
		async pass(ms: number) {
			h.advance(ms);
			await passFrames(h);
		},
		/** 도착한 그림의 준비를 확인할 때까지 기다렸다가, 거기서 머무는 ms를 보낸다. */
		async leave(ms: number) {
			await passFrames(h);
			expect(h.timers()).toContain(ms);
			h.fire(ms);
			await passFrames(h);
		}
	};
}

it('앞 슬라이드의 마지막 화면에서 넘어와 끝에 서고, 끝난 자리를 한 번만 알린다', async () => {
	const h = await shown({ segment: 's2', beat: 0 });
	h.play(3, 's2', null);
	await h.pass(0);
	expect(h.places().at(-1)).toEqual({ segment: 's2', t: 0 });
	await h.leave(400);
	await h.pass(300);
	expect(h.places().at(-1)).toEqual({ segment: 's2', t: 0.5 });
	await h.pass(300);
	expect(h.places().at(-1)).toEqual({ segment: 's2', beat: 0 });
	expect(h.said().some(({ type }) => type === 'preview-played')).toBe(false);
	await h.leave(3000);
	expect(h.said().filter(({ type }) => type !== 'preview-playing')).toEqual([
		{ type: 'preview-played', ...h.stamp, seq: 3, place: { segment: 's2', beat: 0 } }
	]);
	const { length } = h.said();
	await h.pass(500);
	expect(h.said()).toHaveLength(length);
});

it('멈춘 자리의 진행도에서 이어 가고, 덱의 다음 슬라이드로는 넘어가지 않는다', async () => {
	const h = await shown({ segment: 's1', progress: 0.25 });
	h.play(3, 's1', 0.25);
	expect(h.places()).toEqual([{ segment: 's1', progress: expect.closeTo(0.25, 4) }]);
	await h.pass(200);
	expect(h.places().at(-1)).toEqual({ segment: 's1', progress: expect.closeTo(0.375, 4) });
	await h.pass(201);
	expect(h.places().at(-1)).toEqual({ segment: 's1', beat: 1 });
	await h.leave(900);
	await h.pass(400);
	expect(h.places().at(-1)).toEqual({ segment: 's1', progress: 0.75 });
	await h.pass(400);
	expect(h.places().at(-1)).toEqual({ segment: 's1', progress: 1 });
	await h.leave(900);
	expect(h.said().at(-1)).toMatchObject({ type: 'preview-played', place: { segment: 's1', progress: 1 } });
	expect(JSON.stringify(h.said())).not.toContain('s2');
});

it('마지막 멈춤점 뒤에서 시작해 미리보기 끝까지 가도 덱에는 멈춤점이 생기지 않는다', async () => {
	const h = await shown({ segment: 's1', progress: 0.75 });
	h.play(3, 's1', 0.75);
	expect(h.places().at(-1)).toEqual({ segment: 's1', progress: expect.closeTo(0.75, 4) });
	await h.pass(401);
	await h.leave(900);
	expect(h.said().at(-1)).toMatchObject({ type: 'preview-played', place: { segment: 's1', progress: 1 } });
	h.draw(4, { segment: 's1', beat: 2 });
	await h.pass(0);
	expect(h.said().at(-1)).toMatchObject({ type: 'preview-failed' });
});

it('마지막 멈춤점이 범위 끝이면 자동 넘김이 있어도 거기서 그친다', async () => {
	const h = await shown({ segment: 's1', beat: 0 }, PLAN.stops.map((stop, i) => ({ ...stop, progress: i === 1 ? 1 : stop.progress, autoAfter: 700 })));
	h.play(3, 's1', null);
	await h.pass(0);
	expect(h.timers()).not.toContain(700);
	await h.leave(1800);
	await h.pass(800);
	expect(h.timers()).not.toContain(700);
	await h.leave(900);
	expect(new Set(h.said().map(({ type }) => type))).toEqual(new Set(['preview-playing', 'preview-played']));
});

it('지나는 자리에 덱이 자동 넘김을 정했으면 그 시간이 지나 저절로 다음 자리로 간다', async () => {
	const h = await shown({ segment: 's1', beat: 0 }, timeline.stops.map((stop) => ({ ...stop, autoAfter: 700 })));
	h.play(3, 's1', null);
	await h.pass(0);
	await h.leave(1800);
	await h.pass(800);
	expect(h.places().at(-1)).toEqual({ segment: 's1', beat: 1 });
	await h.leave(700);
	await h.pass(600);
	expect(h.places().at(-1)).toEqual({ segment: 's1', beat: 2 });
	await h.leave(900);
	expect(h.said().at(-1)).toMatchObject({ type: 'preview-played', place: { segment: 's1', beat: 2 } });
});

it('다른 그림을 청하면 그 자리에서 그치고, 그친 재생은 더 답하지 않는다', async () => {
	const h = await shown({ segment: 's1', beat: 0 });
	h.play(3, 's1', null);
	await h.pass(0);
	await h.leave(1800);
	await h.pass(200);
	const { length } = h.said();
	h.draw(4, { segment: 's1', progress: 0.1 });
	await h.pass(900);
	expect(h.said().slice(length).map(({ type, seq }) => [type, seq])).toEqual([['preview-drawn', 4]]);
	expect(lastInput(h, 'a')).toMatchObject({ progress: 0.1, mode: 'edit' });
	expect(h.timers()).toEqual([]);
});

it('없는 슬라이드와 첫 슬라이드의 전환은 까닭을 답하고, 지난 덱에 청한 재생은 흘려보낸다', async () => {
	const h = await shown({ segment: 's1', beat: 0 });
	h.send({ type: 'preview-play', ...h.stamp, load: 1, seq: 3, segment: 's1', from: null, until: 'end' });
	expect(h.said()).toEqual([]);
	h.play(4, 'gone', null);
	h.play(5, 's1', null, 'arrival');
	expect(h.said()).toMatchObject([{ type: 'preview-failed', seq: 4 }, { type: 'preview-failed', seq: 5 }]);
});
