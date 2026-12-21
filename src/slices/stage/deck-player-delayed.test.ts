import { describe, expect, it } from 'vitest';
import {
	abs, deckMessage, deferred, fakePlayback, fakeScene, flush, FLOW, GEN, key, passFrames, start, stops,
	type Harness, type Input
} from './deck-player-harness.client.ts';
import type { TimelineJson } from './ports.ts';

/** 첫 모핑과 그 뒤 이동은 서로 다른 청크를 쓴다. 둘째 구간에 별도 멈춤점이 없어 연타는 셋째 구간으로 간다. */
async function delayed(kind: 'cut' | 'crossfade' | 'morph', failure?: 'mount' | 'ready' | 'active') {
	const second = FLOW.segments[1];
	if (!second) throw new Error('둘째 구간이 필요하다');
	const enter = { kind: 'morph', dur: 1000, ease: 'linear', params: null };
	const third = { ...enter, kind, dur: kind === 'cut' ? 0 : 1000 };
	const timeline: TimelineJson = {
		...FLOW,
		segments: [
			...FLOW.segments.slice(0, 1),
			{ ...second, enter, morphCandidates: ['heading'] },
			{ ...second, id: 'third', scene: 'c', props: { title: '셋' }, enter: third, morphCandidates: kind === 'morph' ? ['heading'] : [] }
		],
		stops: [...FLOW.stops, { segment: 2, at: 0, progress: 0, dur: third.dur, ease: 'linear', autoAfter: null, pageFrame: null }]
	};
	const middle = deferred<void>();
	const destination = deferred<void>();
	const inputs = new Map<string, Input>();
	const names = ['a', 'b', 'c'];
	const chunks = Object.fromEntries(names.map((name) => {
		const scene = fakeScene(name);
		return [abs(`${GEN}/scenes/${name}.js`), {
			...scene,
			mount(root: HTMLElement, input: Input) {
				if (name === 'c' && failure === 'mount') throw new Error('도착 mount 실패');
				const placed = scene.mount(root, input);
				inputs.set(name, input);
				return {
					...placed,
					ready: name === 'c' && failure === 'ready' ? Promise.reject(new Error('도착 ready 실패')) : Promise.resolve(),
					update(next: Input) {
						if (name === 'c' && next.phase === 'active' && failure === 'active') throw new Error('도착 active 실패');
						inputs.set(name, next);
						placed.update(next);
					}
				};
			}
		}];
	}));
	const h = start({
		heldFrames: true, playback: fakePlayback({ flowing: true }), expandDeck: () => timeline, chunks,
		chunk: (url, real) => {
			if (url.endsWith('/b.js')) return middle.promise.then(() => real);
			if (url.endsWith('/c.js')) return destination.promise.then(() => real);
		}
	});
	h.send(deckMessage(1, { scenes: Object.fromEntries(names.map((name) => [
		name, { js: `${GEN}/scenes/${name}.js`, css: [`${GEN}/assets/${name}.css`] }
	])) }));
	await flush();
	const next = async () => { h.send(key('ArrowRight')); await flush(); };
	const tick = async (ms: number) => { h.advance(ms); h.frame(); await flush(); };
	const interrupt = async () => {
		middle.resolve();
		await passFrames(h);
		await next();
		await passFrames(h);
		await tick(16);
		await tick(500);
		expect(inputs.get('b')).toMatchObject({ phase: 'entering', time: 2.25 });
		await next();
	};
	const only = (name: string, time: number) => {
		const stages = [...h.root.querySelectorAll<HTMLElement>(':scope > .ph-stage')];
		const shown = stages.filter((stage) => stage.style.opacity !== '0');
		expect(shown).toHaveLength(1);
		expect(stages.filter((stage) => !stage.hasAttribute('inert'))).toEqual(shown);
		expect(shown[0]?.textContent).toMatch(new RegExp('^' + name + ':'));
		expect(shown[0]?.style.opacity).toBe('');
		expect(shown[0]?.style.zIndex).toBe('');
		expect(inputs.get(name)).toMatchObject({ phase: 'active', time });
	};
	return { h, inputs, middle, destination, next, tick, interrupt, only };
}

const replies = (h: Harness, type: string) => h.replies.filter((r) => typeof r === 'object' && r !== null && 'type' in r && r.type === type);

describe('전환을 끝낸 뒤 다음 화면이 늦거나 실패한다', () => {
	it('출발 무대만 있을 때는 모핑을 준비하는 동안과 거절 뒤에도 화면과 입력을 지킨다', async () => {
		const { h, middle, next, tick, only } = await delayed('cut');
		await next();
		await tick(3000);
		only('a', 0.8);
		expect(replies(h, 'transition')).toHaveLength(0);
		middle.reject(new Error('둘째 청크 실패'));
		await passFrames(h);
		await tick(1000);
		await passFrames(h);
		only('a', 0.8);
		expect(replies(h, 'transition')).toEqual([expect.objectContaining({ actual: 'crossfade', segment: 's2' })]);
		expect(replies(h, 'stop-failed')).toHaveLength(1);
	});

	it.each(['cut', 'morph', 'crossfade'] as const)('다음 %s 청크가 오지 않아도 지나간 두 원본은 한 장으로 끝낸다', async (kind) => {
		const { h, destination, interrupt, tick, only } = await delayed(kind);
		await interrupt();
		only('b', 2.25);
		await tick(16);
		await tick(3000);
		only('b', 2.25);
		expect(replies(h, 'transition')).toHaveLength(1);
		const failed = expect(h.deck.ready()).rejects.toMatchObject({ name: 'ready-failed', message: expect.stringMatching(/third.*청크 실패/) });
		destination.reject(new Error('청크 실패'));
		await passFrames(h);
		await tick(1000);
		await passFrames(h);
		await failed;
		only('b', 2.25);
		expect(replies(h, 'transition')).toHaveLength(kind === 'morph' ? 2 : 1);
		expect(replies(h, 'stop-failed')).toEqual([expect.objectContaining({ at: 3 })]);
		expect(stops(h.replies)).toEqual([expect.objectContaining({ at: 1 })]);
		expect(h.timers()).toEqual([]);
	});

	it.each(['morph', 'crossfade'] as const)('6초까지 머문 뒤 %s 한 번으로 다음 청크를 기다리거나 실패해도 되감지 않는다', async (kind) => {
		const { h, middle, destination, next, tick, only } = await delayed(kind);
		middle.resolve();
		await passFrames(h);
		await next();
		await passFrames(h);
		await tick(16);
		await tick(1000);
		await tick(3750);
		only('b', 6);
		await next();
		await tick(16);
		await tick(1200);
		only('b', 6);
		const failed = expect(h.deck.ready()).rejects.toMatchObject({ name: 'ready-failed', message: expect.stringMatching(/third.*청크 실패/) });
		destination.reject(new Error('청크 실패'));
		await passFrames(h);
		await tick(1000);
		await passFrames(h);
		await failed;
		only('b', 6);
		expect(replies(h, 'stop-failed')).toEqual([expect.objectContaining({ at: 3 })]);
	});

	it.each(['mount', 'ready', 'active'] as const)('두 청크가 함께 도착해도 %s 실패 뒤 사용할 수 있는 무대가 남는다', async (failure) => {
		const { h, middle, destination, next, tick, only } = await delayed('morph', failure);
		await next();
		await next();
		const failed = expect(h.deck.ready()).rejects.toMatchObject({ name: 'ready-failed', message: expect.stringContaining('도착 ' + failure + ' 실패') });
		middle.resolve();
		destination.resolve();
		await passFrames(h);
		await passFrames(h);
		await tick(16);
		await tick(1000);
		await passFrames(h);
		await failed;
		if (failure === 'mount') only('a', 0.8);
		else only('b', 2.25);
		expect(replies(h, 'stop-failed')).toHaveLength(1);
		expect(stops(h.replies)).toEqual([]);
		expect(replies(h, 'transition')).toEqual([expect.objectContaining({ segment: 'third', actual: 'crossfade' })]);
	});
});
