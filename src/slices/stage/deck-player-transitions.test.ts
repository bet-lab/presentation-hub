import { describe, expect, it } from 'vitest';
import {
	FLOW,
	abs,
	deckMessage,
	deferred,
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
	type Harness,
	type Input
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
		expect(h.replies).toContainEqual(expect.objectContaining({ type: 'transition', requested: 'continue', actual: 'continue' }));
		expect(layer(h, 'a')).toMatchObject({ opacity: '0.75', order: '2' });
		expect(layer(h, 'b')).toMatchObject({ opacity: '', order: '1' });
	});

	it.each([
		['원본과 씨앗이 다른 이어 가기 짝', entering({ kind: 'continue' }, { continueFrom: 0 })],
		['덱을 편 쪽이 짝을 짓지 않은 이어 가기', entering({ kind: 'continue' })]
	])('%s 은 교차로 그린다', async (_name, deck) => {
		const h = await crossing(deck);
		expect(h.replies).toContainEqual(expect.objectContaining({ type: 'transition', requested: 'continue', actual: 'crossfade', reason: expect.any(String) }));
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

	it('모르는 전환은 교차로 그린다', async () => {
		const h = await crossing(entering({ kind: 'wipe' }));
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
	it.each(['crossfade', 'morph'])('공통 앵커 없는 %s 전환에서 앞 구간은 머물던 시각에 서고 기준 시각으로 되감기지 않는다', async (kind) => {
		const h = start({ heldFrames: true, playback: fakePlayback({ flowing: true }), expandDeck: () => entering({ kind }) });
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

/** 실제 그림에는 heading 이 없다. 수집을 기다린 뒤 교차로 갈 때도 기준 그림과 시계가 유지돼야 한다. */
const morph: TimelineJson = {
	...FLOW,
	segments: entering({ kind: 'morph' }).segments.map((segment, i) => i === 1 ? { ...segment, morphCandidates: ['heading'] } : segment)
};

/** 들어오는 기준 그림에서만 준비를 늦춘다. 활성·대기 화면의 그리기는 별개다. */
async function waitingForEntry(timeline: TimelineJson = morph) {
	const entry = deferred<void>();
	const inputs: Input[] = [];
	const b = fakeScene('b');
	const h = start({
		heldFrames: true, playback: fakePlayback({ flowing: true }), expandDeck: () => timeline,
		chunks: {
			[abs(`${GEN}/scenes/a.js`)]: fakeScene('a'),
			[abs(`${GEN}/scenes/b.js`)]: {
				...b,
				mount(target: HTMLElement, input: Input) {
					const mounted = b.mount(target, input);
					return {
						...mounted,
						update(next: Input) {
							inputs.push(next);
							mounted.update(next);
							if (next.phase === 'entering') return entry.promise;
						}
					};
				}
			}
		}
	});
	h.send(deckMessage(1));
	await passFrames(h);
	h.send(key('ArrowRight'));
	await flush();
	return { h, entry, inputs };
}

/** 도착 답과 별도로 보낸 실제 전환 선택만 고른다. */
const reports = (h: Harness) => h.replies.filter((reply) => typeof reply === 'object' && reply !== null && 'type' in reply && reply.type === 'transition');

describe('모핑의 두 기준 화면과 재생 시계', () => {
	it('후보가 비면 첫 프레임에 교차를 알리고 준비 약속이 남아 있어도 들어오는 장면의 시각이 흐른다', async () => {
		const { h, entry, inputs } = await waitingForEntry(entering({ kind: 'morph' }));
		expect(reports(h)).toEqual([expect.objectContaining({
			seq: 1, move: 2, segment: 's2', requested: 'morph', actual: 'crossfade',
			matched: [], excluded: [], reason: '공통으로 선언한 앵커가 없다'
		})]);
		await tick(h, 16);
		await tick(h, 500);
		expect(layer(h, 'b')?.opacity).toBe('0.5');
		expect(inputs.at(-1)).toMatchObject({ phase: 'entering', time: 2.75 });
		entry.resolve();
		await tick(h, 500);
		expect(inputs.at(-1)).toMatchObject({ phase: 'active', time: 3.25 });
		expect(reports(h)).toHaveLength(1);
	});

	it('오래 머문 앞 구간을 마지막 기준 시각으로 되돌리고 두 장면의 입력을 고정한다', async () => {
		const h = start({ heldFrames: true, playback: fakePlayback({ flowing: true }), expandDeck: () => morph });
		h.send(deckMessage(1, { at: 0 }));
		await passFrames(h);
		h.send(key('ArrowRight'));
		await tick(h, 16);
		await tick(h, 800);
		await passFrames(h);
		await tick(h, 500);
		expect(lastInput(h, 'a')?.time).toBeGreaterThan(1.2);
		h.send(key('ArrowRight'));
		await passFrames(h);
		const before = h.updates.length;
		await tick(h, 16);
		await tick(h, 500);
		expect(layer(h, 'b')?.opacity).toBe('0.5');
		expect(lastInput(h, 'a')).toMatchObject({ time: 0.8, phase: 'leaving', progress: 0.5 });
		expect(lastInput(h, 'b')).toMatchObject({ time: 2.25, phase: 'entering', progress: 1 });
		expect(h.updates).toHaveLength(before);
		expect(reports(h)).toEqual([expect.objectContaining({
			seq: 1, move: 3, segment: 's2', requested: 'morph', actual: 'crossfade', matched: [],
			excluded: [expect.objectContaining({ name: 'heading', reason: expect.any(String) })]
		})]);
		await tick(h, 500);
		expect(lastInput(h, 'b')).toMatchObject({ phase: 'active', time: 2.25 });
		await passFrames(h);
		expect(lastInput(h, 'b')).toMatchObject({ phase: 'active' });
		expect(stops(h.replies).at(-1)).toMatchObject({ at: 2 });
	});

	it('시작 전 준비와 글꼴 뒤 프레임 둘은 전환의 1초를 깎지 않는다', async () => {
		const { h, entry } = await waitingForEntry();
		await tick(h, 4000);
		await tick(h, 4000);
		expect(stops(h.replies)).toHaveLength(1);
		expect(layer(h, 'b')?.opacity).toBe('0');
		entry.resolve();
		await flush();
		await tick(h, 10);
		expect(reports(h)).toEqual([]);
		await tick(h, 10);
		expect(reports(h)).toHaveLength(1);
		await tick(h, 1000);
		await tick(h, 250);
		expect(layer(h, 'b')?.opacity).toBe('0.25');
	});

	it.each(['거절', '한도'])('준비 %s 때 그린 두 구간으로 교차하고 도착 그림은 다시 판단한다', async (why) => {
		const { h, entry } = await waitingForEntry();
		if (why === '거절') entry.reject(new Error('영상 탐색 실패'));
		else h.fire(15_000);
		await flush();
		await tick(h, 16);
		await tick(h, 500);
		expect(layer(h, 'a')?.order).toBe('1');
		expect(layer(h, 'b')?.opacity).toBe('0.5');
		expect(reports(h)).toEqual([expect.objectContaining({ actual: 'crossfade', reason: expect.stringContaining(why === '거절' ? '영상 탐색 실패' : '15초') })]);
		await tick(h, 500);
		await passFrames(h);
		entry.reject(new Error('끝난 입력'));
		await flush();
		expect(stops(h.replies).at(-1)).toMatchObject({ at: 2 });
		expect(layer(h, 'b')?.inert).toBe(false);
	});

	it.each(['ArrowRight', 'ArrowLeft', '숨김', '교체', '닫기'])('준비 중 %s 직후 전환과 늦은 거절을 버린다', async (action) => {
		const { h, entry } = await waitingForEntry();
		if (action === '닫기') h.close();
		else if (action === '교체') h.send(deckMessage(2, { at: 0 }));
		else if (action === '숨김') {
			h.setHidden(true);
			expect(h.timers()).toEqual([]);
			h.setHidden(false);
		} else h.send(key(action));
		await passFrames(h);
		entry.reject(new Error('지난 전환'));
		await flush();
		expect(reports(h)).toEqual([]);
		expect(h.timers()).toEqual([]);
		expect(h.replies).not.toContainEqual(expect.objectContaining({ type: 'stop-failed' }));
		if (action === '닫기') expect(h.root.children).toHaveLength(0);
		else {
			const at = action === 'ArrowLeft' ? 1 : action === '교체' ? 0 : 2;
			expect(stops(h.replies)).toEqual([expect.objectContaining({ at: 1 }), expect.objectContaining({ at })]);
			expect(layer(h, at === 2 ? 'b' : 'a')?.inert).toBe(false);
		}
	});
});

describe('모핑 준비와 도착 준비의 범위', () => {
	it.each(['탐색 완료', '영상 오류', '취소'])('장면 준비 다음에도 영상이 탐색 중이면 기다린다. %s', async (end) => {
		const h = start({ heldFrames: true, playback: fakePlayback({ flowing: true }), expandDeck: () => morph });
		h.send(deckMessage(1));
		await passFrames(h);
		const video = document.createElement('video');
		themeRoot(h.root).append(video);
		let seeking = true;
		let paused = false;
		let failed = false;
		Object.defineProperties(video, {
			seeking: { get: () => seeking },
			paused: { get: () => paused },
			pause: { value: () => { paused = true; } },
			error: { get: () => failed ? new Error('영상 오류') : null }
		});
		h.send(key('ArrowRight'));
		await passFrames(h);
		expect(paused).toBe(true);
		expect(reports(h)).toEqual([]);
		if (end === '취소') h.send(key('ArrowLeft'));
		failed = end !== '탐색 완료';
		seeking = false;
		video.dispatchEvent(new Event(failed ? 'error' : 'seeked'));
		await passFrames(h);
		if (end === '취소') expect(reports(h)).toEqual([]);
		else expect(reports(h)).toEqual([expect.objectContaining({
			reason: expect.stringContaining(failed ? '영상 탐색에 실패' : '앵커 짝이 없다')
		})]);
	});

	it.each(['청크', 'mount'])('기준 장면을 올리지 못한 %s 실패를 같은 이동에서 다시 시도하거나 성공으로 바꾸지 않는다', async (kind) => {
		const chunk = deferred<void>();
		const target = abs(`${GEN}/scenes/b.js`);
		const scene = fakeScene('b');
		const h = start({
			heldFrames: true, playback: fakePlayback({ flowing: true }), expandDeck: () => morph,
			chunks: {
				[abs(`${GEN}/scenes/a.js`)]: fakeScene('a'),
				[target]: { ...scene, mount() { throw new Error('mount 실패'); } }
			},
			chunk: (url, real) => url === target ? chunk.promise.then(() => real) : undefined
		});
		h.send(deckMessage(1));
		await flush();
		h.send(key('ArrowRight'));
		await flush();
		if (kind === '청크') chunk.reject(new Error('청크 실패'));
		else chunk.resolve();
		await flush();
		const failed = expect(h.deck.ready()).rejects.toMatchObject({
			name: 'ready-failed', message: expect.stringMatching(new RegExp(`s2.*${kind} 실패`))
		});
		await tick(h, 16);
		await tick(h, 1000);
		await passFrames(h);
		await failed;
		expect(h.imported.filter((url) => url === target)).toHaveLength(1);
		expect(stops(h.replies)).toEqual([]);
		expect(h.replies).toContainEqual(expect.objectContaining({ type: 'stop-failed', at: 2 }));
	});

	it('두 기준 구간의 청크·스타일·문서 글꼴까지 기다리고, 셋째 구간 청크는 도착 준비에서만 기다린다', async () => {
		const second = morph.segments[1];
		if (!second) throw new Error('둘째 구간이 필요하다');
		const timeline: TimelineJson = {
			...morph,
			segments: [...morph.segments, { ...second, id: 'later', scene: 'c' }],
			stops: [...morph.stops, { segment: 2, at: 0, progress: 0, dur: 0, ease: 'linear', autoAfter: null, pageFrame: null }]
		};
		const next = deferred<void>();
		const style = deferred<void>();
		const fonts = deferred<void>();
		const later = deferred<void>();
		const h = start({
			heldFrames: true, playback: fakePlayback({ flowing: true }), expandDeck: () => timeline,
			chunks: Object.fromEntries(['a', 'b', 'c'].map((name) => [abs(`${GEN}/scenes/${name}.js`), fakeScene(name)])),
			chunk: (url, real) => {
				if (url.endsWith('/b.js')) return next.promise.then(() => real);
				if (url.endsWith('/c.js')) return later.promise.then(() => real);
			},
			styleLoaded: (link) => link.dataset.sceneStyle === 'b' ? style.promise : Promise.resolve(),
			fontsReady: () => fonts.promise
		});
		h.send(deckMessage(1, { scenes: {
			a: { js: `${GEN}/scenes/a.js`, css: [] },
			b: { js: `${GEN}/scenes/b.js`, css: [`${GEN}/assets/b.css`] },
			c: { js: `${GEN}/scenes/c.js`, css: [] }
		} }));
		await flush();
		h.send(key('ArrowRight'));
		await passFrames(h);
		expect(h.imported).toContain(abs(`${GEN}/scenes/c.js`));
		for (const request of [next, style, fonts]) {
			if (request === fonts) {
				expect(layer(h, 'a')).toMatchObject({ order: '1', inert: true });
				expect(layer(h, 'b')).toMatchObject({ order: '2', inert: false });
			} else {
				expect(layer(h, 'a')).toMatchObject({ opacity: '', order: '', inert: false });
				expect(layer(h, 'b')).toBeUndefined();
			}
			expect(reports(h)).toEqual([]);
			expect(h.playback.events.filter((e) => 'tick' in e)).toHaveLength(0);
			request.resolve();
			await passFrames(h);
		}
		expect(reports(h)).toHaveLength(1);
		await tick(h, 16);
		await tick(h, 1000);
		await passFrames(h);
		expect(stops(h.replies)).toEqual([]);
		later.resolve();
		await passFrames(h);
		expect(stops(h.replies)).toEqual([{ type: 'stop', seq: 1, at: 2 }]);
	});

	it('올린 장면의 첫 그림이 실패하면 두 화면을 교차해도 도착의 ready는 구간 이름과 함께 거절된다', async () => {
		const first = deferred<void>();
		const b = fakeScene('b');
		const h = start({
			heldFrames: true, playback: fakePlayback({ flowing: true }), expandDeck: () => morph,
			chunks: {
				[abs(`${GEN}/scenes/a.js`)]: fakeScene('a'),
				[abs(`${GEN}/scenes/b.js`)]: {
					...b,
					mount: (target: HTMLElement, input: Input) => ({ ...b.mount(target, input), ready: first.promise })
				}
			}
		});
		h.send(deckMessage(1));
		await flush();
		h.send(key('ArrowRight'));
		await flush();
		first.reject(new Error('첫 그림 실패'));
		await flush();
		await tick(h, 16);
		await tick(h, 500);
		expect(layer(h, 'b')?.opacity).toBe('0.5');
		const failed = expect(h.deck.ready()).rejects.toMatchObject({ name: 'ready-failed', message: expect.stringMatching(/s2.*첫 그림 실패/) });
		await tick(h, 500);
		await passFrames(h);
		await failed;
		expect(stops(h.replies)).toEqual([]);
	});
});

/** 첫 화면은 보이지만 중간과 도착 구간은 아직 청크를 받지 못한 상태에서 두 번 넘긴다. */
async function rapidMorph() {
	const second = morph.segments[1];
	if (!second) throw new Error('둘째 구간이 필요하다');
	const timeline: TimelineJson = {
		...FLOW,
		segments: [...FLOW.segments, { ...second, id: 'third', scene: 'c', props: { title: '셋' } }],
		stops: [...FLOW.stops, { segment: 2, at: 0, progress: 0, dur: 1000, ease: 'linear', autoAfter: null, pageFrame: null }]
	};
	const middle = deferred<void>();
	const destination = deferred<void>();
	const names = ['a', 'b', 'c'];
	const h = start({
		heldFrames: true, playback: fakePlayback({ flowing: true }), expandDeck: () => timeline,
		chunks: Object.fromEntries(names.map((name) => [abs(`${GEN}/scenes/${name}.js`), fakeScene(name)])),
		chunk: (url, real) => {
			if (url.endsWith('/b.js')) return middle.promise.then(() => real);
			if (url.endsWith('/c.js')) return destination.promise.then(() => real);
		}
	});
	h.send(deckMessage(1, { scenes: Object.fromEntries(names.map((name) => [
		name, { js: `${GEN}/scenes/${name}.js`, css: [`${GEN}/assets/${name}.css`] }
	])) }));
	await flush();
	const first = themeRoot(h.root);
	h.send(key('ArrowRight'));
	await flush();
	h.send(key('ArrowRight'));
	await flush();
	const expectFirst = () => {
		expect(themeRoot(h.root)).toBe(first);
		expect(layer(h, 'a')).toEqual({ text: 'a:하나', opacity: '', order: '', inert: false });
	};
	return { h, middle, destination, expectFirst };
}

describe('연타로 두 구간을 건너뛴 모핑', () => {
	it.each(['중간', '도착'])('%s 청크가 먼저 와도 두 기준 그림을 놓을 때까지 첫 화면과 입력을 유지한다', async (early) => {
		const { h, middle, destination, expectFirst } = await rapidMorph();
		expectFirst();
		const [one, two] = early === '중간' ? [middle, destination] as const : [destination, middle] as const;
		one.resolve();
		await passFrames(h);
		expectFirst();
		expect(reports(h)).toEqual([]);
		expect(stops(h.replies)).toEqual([]);
		const ready = h.deck.ready();
		two.resolve();
		await passFrames(h);
		expect(layer(h, 'a')).toBeUndefined();
		expect(layer(h, 'b')).toMatchObject({ opacity: '', order: '1', inert: true });
		expect(layer(h, 'c')).toMatchObject({ opacity: '0', order: '2', inert: false });
		expect(reports(h)).toEqual([expect.objectContaining({ segment: 'third', actual: 'crossfade' })]);
		await tick(h, 16);
		await tick(h, 1000);
		await passFrames(h);
		await ready;
		expect(stops(h.replies)).toEqual([{ type: 'stop', seq: 1, at: 3 }]);
		expect(layer(h, 'b')).toMatchObject({ opacity: '0', inert: true });
		expect(themeRoot(h.root).textContent).toBe('c:셋');
		expect(h.imported).toHaveLength(3);
		expect(h.timers()).toEqual([]);
	});

	it('도착이 실패한 뒤 중간 청크가 풀려도 첫 무대와 실패 답이 남는다', async () => {
		const { h, middle, destination, expectFirst } = await rapidMorph();
		const failed = expect(h.deck.ready()).rejects.toMatchObject({ name: 'ready-failed', message: expect.stringMatching(/third.*도착 실패/) });
		destination.reject(new Error('도착 실패'));
		await flush();
		await tick(h, 16);
		await tick(h, 1000);
		await passFrames(h);
		await failed;
		middle.resolve();
		await passFrames(h);
		expectFirst();
		expect(h.timers()).toEqual([]);
		expect(stops(h.replies)).toEqual([]);
		expect(reports(h)).toEqual([expect.objectContaining({ segment: 'third', actual: 'crossfade', reason: expect.stringContaining('도착 실패') })]);
		expect(h.replies.filter((reply) => typeof reply === 'object' && reply !== null && 'type' in reply && reply.type === 'stop-failed')).toHaveLength(1);
		expect(document.querySelectorAll('link[data-scene-style]')).toHaveLength(1);
	});

	it('중간 청크가 실패하면 바로 알리고, 미리 받은 도착 구간을 한 번만 올린다', async () => {
		const { h, middle, destination, expectFirst } = await rapidMorph();
		middle.reject(new Error('중간 실패'));
		await flush();
		expectFirst();
		expect(reports(h)).toEqual([expect.objectContaining({ actual: 'crossfade', reason: expect.stringMatching(/s2.*중간 실패/) })]);
		destination.resolve();
		await flush();
		await tick(h, 16);
		await tick(h, 500);
		expectFirst();
		const failed = expect(h.deck.ready()).rejects.toMatchObject({ name: 'ready-failed', message: expect.stringMatching(/s2.*중간 실패/) });
		await tick(h, 500);
		await passFrames(h);
		await failed;
		expect(themeRoot(h.root).textContent).toBe('c:셋');
		expect(h.imported).toHaveLength(3);
		expect(h.timers()).toEqual([]);
	});

	it('도착 청크만 준비됐을 때 처음으로 취소하면 스타일을 떼고 늦게 온 중간 구간만 숨겨 둔다', async () => {
		const { h, middle, destination, expectFirst } = await rapidMorph();
		destination.resolve();
		await flush();
		expectFirst();
		expect(document.querySelector('link[data-scene-style="c"]')).not.toBeNull();
		h.send(key('Home'));
		await flush();
		expect(document.querySelector('link[data-scene-style="c"]')).toBeNull();
		middle.resolve();
		await passFrames(h);
		expectFirst();
		expect(layer(h, 'b')).toMatchObject({ opacity: '0', inert: true });
		expect(reports(h)).toEqual([]);
		expect(stops(h.replies)).toEqual([{ type: 'stop', seq: 1, at: 0 }]);
		expect(h.timers()).toEqual([]);
	});
});
