import { describe, expect, it } from 'vitest';
import {
	FLOW,
	abs,
	deckMessage,
	fakePlayback,
	fakeScene,
	flush,
	GEN,
	isUpdate,
	key,
	lastInput,
	passFrames,
	start,
	stops,
	themeRoot,
	type Harness
} from './deck-player-harness.client.ts';
import type { TimelineJson } from './ports.ts';

// 구간을 넘는 이동(전환)의 프레임마다 나가는 구간과 들어오는 구간을 겹쳐 그리는지. 불투명도와 쌓는 차례는 구간의 무대 틀(.ph-stage)에
// 걸린다. 재생은 실제와 같은 프레임을 내는 가짜이고(전환 도중의 프레임에 나가는 구간과 t 를 싣는다), 프레임과 시계는 시험이 옮긴다.

/** FLOW 의 구간 1(b)에 들어오는 전환을 바꾼 덱. 자리 2 로 가는 이동이 구간을 넘어 1000ms 걸린다 */
const entering = (enter: { kind: string; ease?: string }, o: { seed?: number; continueFrom?: number | null } = {}): TimelineJson => ({
	...FLOW,
	segments: FLOW.segments.map((segment, i) =>
		i === 1
			? {
					...segment,
					seed: o.seed ?? segment.seed,
					enter: { kind: enter.kind, dur: 1000, ease: enter.ease ?? 'linear', params: null },
					continueFrom: o.continueFrom ?? null
				}
			: segment
	)
});

type Layer = { text: string; opacity: string; order: string; inert: boolean };

/** 무대 뿌리 아래 구간마다의 무대 틀: 그 안의 글, 건 불투명도와 쌓는 차례, 입력을 받지 않는지 */
const layers = (h: Harness): Layer[] =>
	[...h.root.querySelectorAll<HTMLElement>(':scope > .ph-stage')].map((stage) => ({
		text: stage.textContent ?? '',
		opacity: stage.style.opacity,
		order: stage.style.zIndex,
		inert: stage.hasAttribute('inert')
	}));
const layer = (h: Harness, label: string): Layer | undefined => layers(h).find((l) => l.text.startsWith(`${label}:`));

/** 자리 1(구간 0 의 끝 자리)에 선 뒤 다음 키로 구간 1 로 넘어가기 시작한다. 첫 프레임(t = 0)이 그려져 있다 */
async function crossing(timeline: TimelineJson, o: { ease?: (name: string, t: number) => number } = {}): Promise<Harness> {
	const h = start({ heldFrames: true, playback: fakePlayback({ flowing: true }), expandDeck: () => timeline, ease: o.ease });
	h.send(deckMessage(1, { at: 1 }));
	await passFrames(h);
	expect(stops(h.replies)).toEqual([{ type: 'stop', seq: 1, at: 1 }]);
	h.send(key('ArrowRight'));
	await flush();
	return h;
}

/** 시계를 ms 만큼 옮기고 프레임 하나를 지난다 */
async function tick(h: Harness, ms: number): Promise<void> {
	h.advance(ms);
	h.frame();
	await flush();
}

describe('전환을 그린다', () => {
	it('교차: 나가는 구간을 아래에 다 보이게 두고, 들어오는 구간을 그 위에서 t 만큼 보이게 한다', async () => {
		const h = await crossing(entering({ kind: 'crossfade' }));
		// 첫 프레임(t = 0). 들어오는 구간은 위에 놓였지만 아직 보이지 않는다. 입력은 들어오는 구간만 받는다
		expect(layer(h, 'a')).toMatchObject({ opacity: '', order: '1', inert: true });
		expect(layer(h, 'b')).toMatchObject({ opacity: '0', order: '2', inert: false });
		// 재생은 처음 온 틱에서 때를 잡는다(t = 0). 그 뒤 250ms 마다 t 가 0.25 씩 오른다
		await tick(h, 16);
		await tick(h, 250);
		expect(h.playback.frames.at(-1)?.transition).toEqual({ from: 0, t: 0.25 });
		expect(layer(h, 'a')).toMatchObject({ opacity: '', order: '1', inert: true });
		expect(layer(h, 'b')).toMatchObject({ opacity: '0.25', order: '2', inert: false });
		await tick(h, 500);
		expect(layer(h, 'b')).toMatchObject({ opacity: '0.75', order: '2' });
		// 전환 도중에는 닿았다고 답하지 않는다
		expect(stops(h.replies)).toHaveLength(1);
		// 닿으면 겹침을 거둔다: 들어온 구간만 다 보이고, 나간 구간은 숨긴 채 미리 띄운 구간으로 남는다
		await tick(h, 250);
		expect(h.playback.frames.at(-1)).toMatchObject({ stop: 2, t: 1, transition: null });
		expect(layer(h, 'a')).toMatchObject({ opacity: '0', order: '', inert: true });
		expect(layer(h, 'b')).toMatchObject({ opacity: '', order: '', inert: false });
		await passFrames(h);
		expect(stops(h.replies).at(-1)).toEqual({ type: 'stop', seq: 1, at: 2 });
	});

	it('페이드: 앞 절반에는 나가는 구간만 옅어지고, 뒤 절반에는 들어오는 구간만 짙어진다', async () => {
		const h = await crossing(entering({ kind: 'fade' }));
		expect(layer(h, 'a')).toMatchObject({ opacity: '', inert: true });
		expect(layer(h, 'b')).toMatchObject({ opacity: '0', inert: false });
		await tick(h, 16);
		await tick(h, 250);
		expect(layer(h, 'a')).toMatchObject({ opacity: '0.5' });
		expect(layer(h, 'b')).toMatchObject({ opacity: '0' });
		await tick(h, 500);
		expect(layer(h, 'a')).toMatchObject({ opacity: '0' });
		expect(layer(h, 'b')).toMatchObject({ opacity: '0.5' });
	});

	it('짝이 맞는 이어 가기: 들어오는 구간을 아래에 다 보이게 두고, 나가는 구간이 그 위에서 옅어진다', async () => {
		// 구간 1 이 구간 0 을 원본으로 이어 간다(덱을 편 쪽이 짝지었고 씨앗이 같다)
		const h = await crossing(entering({ kind: 'continue' }, { seed: FLOW.segments[0]?.seed, continueFrom: 0 }));
		expect(layer(h, 'a')).toMatchObject({ opacity: '', order: '2', inert: true });
		expect(layer(h, 'b')).toMatchObject({ opacity: '', order: '1', inert: false });
		await tick(h, 16);
		await tick(h, 250);
		expect(layer(h, 'a')).toMatchObject({ opacity: '0.75', order: '2' });
		expect(layer(h, 'b')).toMatchObject({ opacity: '', order: '1' });
	});

	it.each([
		['원본과 씨앗이 다른 이어 가기 짝', entering({ kind: 'continue' }, { continueFrom: 0 })],
		['덱을 편 쪽이 짝을 짓지 않은 이어 가기', entering({ kind: 'continue' })]
	])('%s 은 교차로 그린다', async (_name, deck) => {
		const h = await crossing(deck);
		await tick(h, 16);
		await tick(h, 250);
		expect(layer(h, 'a')).toMatchObject({ opacity: '', order: '1' });
		expect(layer(h, 'b')).toMatchObject({ opacity: '0.25', order: '2' });
	});

	it.each(['push', 'zoom'])('%s 에 이징을 한 번 걸고 이전으로 취소하면 원래 배율과 입력으로 돌아온다', async (kind) => {
		const h = await crossing(entering({ kind, ease: 'ease-out' }), { ease: (_name, t) => t * t });
		const here = () => h.root.querySelector<HTMLElement>('.ph-stage:not([inert])');
		await tick(h, 16);
		await tick(h, 500);
		if (kind === 'push') {
			expect(here()?.style.transform).toContain('translateX(960px)');
			expect(here()?.style.clipPath).toContain('960px');
			expect(h.root.querySelector<HTMLElement>('.ph-stage[inert]')?.style.transform).toContain('translateX(-320px)');
		} else {
			expect(here()?.style.transform).toContain('scale(0.925)');
			expect(here()?.style.opacity).toBe('0.25');
		}
		h.send(key('ArrowLeft'));
		await flush();
		expect(here()?.textContent).toContain('a:');
		for (const stage of h.root.querySelectorAll<HTMLElement>('.ph-stage')) {
			expect(stage.style.clipPath).toBe('');
			expect(stage.style.transform).toMatch(/^translate\([^)]+\) scale\([^)]+\)$/);
		}
	});

	it.each(['morph', 'wipe'])('아직 그리지 않는 전환 %s 는 교차로 그린다', async (kind) => {
		const h = await crossing(entering({ kind }));
		await tick(h, 16);
		await tick(h, 250);
		expect(layer(h, 'a')).toMatchObject({ opacity: '', order: '1' });
		expect(layer(h, 'b')).toMatchObject({ opacity: '0.25', order: '2' });
	});

	it('자르기로 들어오는 구간은 전환의 프레임이 와도 들어오는 구간만 보인다', async () => {
		// FLOW 의 구간 1 은 자르기다(가짜 재생은 자리의 dur 로 전환의 프레임을 낸다)
		const h = await crossing(FLOW);
		await tick(h, 16);
		await tick(h, 250);
		expect(layer(h, 'a')).toMatchObject({ opacity: '0', inert: true });
		expect(layer(h, 'b')).toMatchObject({ opacity: '', inert: false });
		expect(themeRoot(h.root).textContent).toBe('b:둘');
	});
});

describe('나가는 구간의 시각', () => {
	it('앞으로 와서 머물던 구간은 전환이 시작돼도 그리던 시각에 서고, 기준 시각으로 되감기지 않는다', async () => {
		const h = start({ heldFrames: true, playback: fakePlayback({ flowing: true }), expandDeck: () => entering({ kind: 'crossfade' }) });
		h.send(deckMessage(1, { at: 0 }));
		await passFrames(h);
		// 자리 1(구간 0 의 끝 자리, 기준 시각 0.8초)로 앞으로 가서(800ms) 닿은 뒤 500ms 를 머문다. 머무는 동안 장면 시각이 흐른다
		h.send(key('ArrowRight'));
		await flush();
		await tick(h, 16);
		await tick(h, 800);
		await passFrames(h);
		expect(stops(h.replies).at(-1)).toEqual({ type: 'stop', seq: 1, at: 1 });
		await tick(h, 500);
		const dwelt = lastInput(h, 'a')?.time ?? 0;
		expect(dwelt).toBeCloseTo(1.3, 5);
		// 구간을 넘는 다음 키. 전환의 첫 프레임에서 나가는 구간은 phase 만 leaving 으로 바뀌고, 진행도와 시각은 그리던 그대로다
		h.send(key('ArrowRight'));
		await flush();
		expect(h.playback.frames.at(-1)?.transition).toEqual({ from: 0, t: 0 });
		expect(lastInput(h, 'a')).toMatchObject({ phase: 'leaving', progress: 0.5, time: dwelt });
		// 전환이 가는 동안에도 그 시각에 서 있다(다시 그리지 않는다)
		const drawn = h.updates.length;
		await tick(h, 16);
		await tick(h, 250);
		expect(lastInput(h, 'a')).toMatchObject({ phase: 'leaving', progress: 0.5, time: dwelt });
		expect(h.updates.slice(drawn).filter((u) => isUpdate(u) && u.label === 'a')).toEqual([]);
	});

	it('가는 도중의 다음으로 구간을 넘으면 나가는 구간은 그 이동을 끝낸 화면(끝 자리의 진행도와 기준 시각)이다', async () => {
		const h = start({ heldFrames: true, playback: fakePlayback({ flowing: true }), expandDeck: () => entering({ kind: 'crossfade' }) });
		h.send(deckMessage(1, { at: 0 }));
		await passFrames(h);
		// 자리 1 로 가는 도중(400ms, 시각 0.4초)에 다음 키를 누른다. 재생은 그 이동을 끝낸 것으로 보고 구간을 넘기 시작한다
		h.send(key('ArrowRight'));
		await flush();
		await tick(h, 16);
		await tick(h, 400);
		expect(lastInput(h, 'a')?.time).toBeCloseTo(0.4, 5);
		h.send(key('ArrowRight'));
		await flush();
		expect(h.playback.frames.at(-1)?.transition).toEqual({ from: 0, t: 0 });
		expect(lastInput(h, 'a')).toMatchObject({ phase: 'leaving', progress: 0.5, time: 0.8 });
	});
});

describe('전환의 이징', () => {
	it('전환의 t 를 들어오는 구간의 이징 이름으로 이징 포트에 넣어 굽힌다', async () => {
		const calls: { name: string; t: number }[] = [];
		const h = await crossing(entering({ kind: 'crossfade', ease: 'ease-out' }), {
			ease: (name, t) => {
				calls.push({ name, t });
				return t === 0 ? 0 : 0.6;
			}
		});
		await tick(h, 16);
		await tick(h, 250);
		expect(calls.at(-1)).toEqual({ name: 'ease-out', t: 0.25 });
		expect(layer(h, 'b')).toMatchObject({ opacity: '0.6' });
		// 전환이 끝난 프레임(닿음, 머묾)은 굽히지 않는다
		await tick(h, 750);
		const asked = calls.length;
		await tick(h, 100);
		expect(h.playback.frames.at(-1)?.transition).toBeNull();
		expect(calls).toHaveLength(asked);
	});

	it('이징 포트가 0–1 밖의 값을 돌려주면 0–1 로 잘라 쓴다', async () => {
		const h = await crossing(entering({ kind: 'crossfade' }), { ease: (_name, t) => (t === 0 ? -0.2 : 1.3) });
		expect(layer(h, 'b')).toMatchObject({ opacity: '0' });
		await tick(h, 16);
		await tick(h, 250);
		expect(layer(h, 'b')).toMatchObject({ opacity: '' });
		expect(layer(h, 'a')).toMatchObject({ opacity: '' });
	});

	it('이징 포트가 던지면 그 프레임을 그리지 않고, 그 이동은 닿은 자리의 stop-failed 로 답한다', async () => {
		const h = await crossing(entering({ kind: 'crossfade' }), {
			ease: () => {
				throw new Error('모르는 곡선');
			}
		});
		// 전환의 첫 프레임을 그리지 못해 앞 화면이 그대로다
		expect(themeRoot(h.root).textContent).toBe('a:하나');
		await tick(h, 16);
		await tick(h, 500);
		await tick(h, 500);
		await passFrames(h);
		expect(h.replies.at(-1)).toEqual({ type: 'stop-failed', seq: 1, at: 2, message: '전환의 이징을 얻지 못했다: 모르는 곡선' });
	});
});

describe('전환 도중의 이전', () => {
	it('나가던 구간이 지금 구간이 되어 기준 시각으로 그려지고 겹침이 걷힌다', async () => {
		const h = start({ heldFrames: true, playback: fakePlayback({ flowing: true }), expandDeck: () => entering({ kind: 'crossfade' }) });
		h.send(deckMessage(1, { at: 0 }));
		await passFrames(h);
		// 자리 1(구간 0 의 끝 자리, 기준 시각 0.8초)로 앞으로 가서 닿은 뒤 500ms 를 머문다. 그린 시각이 기준 시각을 지난다
		h.send(key('ArrowRight'));
		await flush();
		await tick(h, 16);
		await tick(h, 800);
		await passFrames(h);
		await tick(h, 500);
		const dwelt = lastInput(h, 'a')?.time ?? 0;
		expect(dwelt).toBeCloseTo(1.3, 5);
		// 구간을 넘는 다음 키. 전환이 가는 동안 나가는 구간은 그리던 시각에 서서 들어오는 구간과 겹쳐 보인다
		h.send(key('ArrowRight'));
		await flush();
		await tick(h, 16);
		await tick(h, 250);
		expect(lastInput(h, 'a')).toMatchObject({ phase: 'leaving', time: dwelt });
		expect(layer(h, 'a')).toMatchObject({ opacity: '', order: '1', inert: true });
		expect(layer(h, 'b')).toMatchObject({ opacity: '0.25', order: '2', inert: false });
		// 전환 도중(t = 0.25)의 이전 키. 떠나던 자리 1 로 건너뛴다: 나가던 구간이 지금 구간이고, 그 자리의 기준 화면이다
		h.send(key('ArrowLeft'));
		await flush();
		expect(h.playback.frames.at(-1)).toMatchObject({ stop: 1, t: 1, time: 0.8, transition: null });
		expect(lastInput(h, 'a')).toMatchObject({ phase: 'active', progress: 0.5, time: 0.8 });
		// 겹침이 걷힌다: 지금 구간만 다 보이고 입력을 받으며, 들어오던 구간은 숨긴 채 미리 띄운 구간으로 남는다
		expect(layer(h, 'a')).toMatchObject({ opacity: '', order: '', inert: false });
		expect(layer(h, 'b')).toMatchObject({ opacity: '0', order: '', inert: true });
		expect(lastInput(h, 'b')).toMatchObject({ phase: 'idle' });
		await passFrames(h);
		expect(stops(h.replies).at(-1)).toEqual({ type: 'stop', seq: 1, at: 1 });
	});
});

describe('전환 도중의 다음', () => {
	/** 구간 1(b)에 자리 하나를 더 둔 덱. 자리 2 로는 교차로 넘어가고, 자리 3 은 같은 구간 안이다 */
	const longer: TimelineJson = {
		...entering({ kind: 'crossfade' }),
		stops: [...FLOW.stops, { segment: 1, progress: 1, at: 3, dur: 800, ease: 'ease-in-out', autoAfter: null, pageFrame: null }]
	};

	it('전환을 끝내고 다음 이동을 시작한다: 겹침을 거두고 들어온 구간만 보이며, 지나친 자리는 답하지 않는다', async () => {
		const scenes = { [abs(`${GEN}/scenes/a.js`)]: fakeScene('a'), [abs(`${GEN}/scenes/b.js`)]: fakeScene('b') };
		const h = start({ heldFrames: true, playback: fakePlayback({ flowing: true }), expandDeck: () => longer, chunks: scenes });
		h.send(deckMessage(1, { at: 1 }));
		await passFrames(h);
		h.send(key('ArrowRight'));
		await flush();
		await tick(h, 16);
		await tick(h, 250);
		expect(layer(h, 'a')).toMatchObject({ opacity: '', order: '1' });
		expect(layer(h, 'b')).toMatchObject({ opacity: '0.25', order: '2' });
		// 전환 도중(t = 0.25)의 다음 키
		h.send(key('ArrowRight'));
		await flush();
		expect(h.playback.frames.at(-1)).toMatchObject({ stop: 3, transition: null });
		expect(layer(h, 'a')).toMatchObject({ opacity: '0', order: '', inert: true });
		expect(layer(h, 'b')).toMatchObject({ opacity: '', order: '', inert: false });
		await tick(h, 16);
		await tick(h, 800);
		await passFrames(h);
		// 자리 2 는 지나쳤다. 닿은 자리 3 만 답한다
		expect(stops(h.replies)).toEqual([
			{ type: 'stop', seq: 1, at: 1 },
			{ type: 'stop', seq: 1, at: 3 }
		]);
	});
});
