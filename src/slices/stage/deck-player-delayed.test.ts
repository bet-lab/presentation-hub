import { describe, expect, it } from 'vitest';
import {
	abs, deckMessage, deferred, fakePlayback, fakeScene, flush, FLOW, GEN, key, passFrames, start, stops,
	type Harness, type Input
} from './deck-player-harness.client.ts';
import type { TimelineJson } from './ports.ts';

/** 첫 모핑과 그 뒤 이동은 서로 다른 청크를 쓴다. 둘째 구간에 별도 멈춤점이 없어 연타는 셋째 구간으로 간다. */
async function delayed(
	kind: 'cut' | 'crossfade' | 'morph' | 'push' | 'zoom' | 'fade' | 'continue' | 'unpaired',
	failure?: 'mount' | 'ready' | 'active' | 'source' | 'pending' | 'waiting' | 'outgoing' | 'both'
) {
	const second = FLOW.segments[1];
	if (!second) throw new Error('둘째 구간이 필요하다');
	const enter = { kind: 'morph', dur: 1000, ease: 'linear', params: null };
	const third = { ...enter, kind: kind === 'unpaired' ? 'morph' : kind, dur: kind === 'cut' ? 0 : 1000 };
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
	const activation = deferred<void>();
	let pending = failure === 'pending';
	let waiting = failure === 'waiting' || failure === 'both';
	const outgoing = deferred<void>();
	const destroyed: string[] = [];
	const inputs = new Map<string, Input>();
	const names = ['a', 'b', 'c'];
	const chunks = Object.fromEntries(names.map((name) => {
		const scene = fakeScene(name);
		return [abs(`${GEN}/scenes/${name}.js`), {
			...scene,
			mount(root: HTMLElement, input: Input) {
				if (name === 'b' && failure === 'source') throw new Error('출발 mount 실패');
				if (name === 'c' && failure === 'mount') throw new Error('도착 mount 실패');
				const placed = scene.mount(root, input);
				inputs.set(name, input);
				const first = name === 'c' && waiting;
				if (first) waiting = false;
				return {
					...placed,
					ready: first ? activation.promise : name === 'c' && failure === 'ready' ? Promise.reject(new Error('도착 ready 실패'))
						: name === 'b' && (failure === 'outgoing' || failure === 'both') ? outgoing.promise : Promise.resolve(),
					destroy() { destroyed.push(name); placed.destroy(); },
					update(next: Input) {
						if (name === 'c' && next.phase === 'active' && failure === 'active') throw new Error('도착 active 실패');
						inputs.set(name, next);
						placed.update(next);
						if (name === 'c' && next.phase === 'active' && pending) {
							pending = false;
							return activation.promise;
						}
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
	return { h, inputs, middle, destination, activation, outgoing, next, tick, interrupt, only, destroyed };
}

async function leaveAtSix(kind: 'push' | 'zoom' | 'crossfade' | 'morph') {
	const trial = await delayed(kind, 'pending');
	const { h, middle, destination, next, tick, only } = trial;
	middle.resolve();
	destination.resolve();
	await passFrames(h);
	await next();
	await passFrames(h);
	await tick(16);
	await tick(1000);
	await tick(3750);
	only('b', 6);
	await next();
	if (kind === 'morph') await passFrames(h);
	await tick(16);
	return trial;
}

const replies = (h: Harness, type: string) => h.replies.filter((r) => typeof r === 'object' && r !== null && 'type' in r && r.type === type);

describe('출발 구간을 받기 전에 다시 넘긴다', () => {
	it.each(['cut', 'crossfade', 'push'] as const)('%s 도착 첫 준비가 늦게 실패하면 실제로 보이던 무대를 같은 입력으로 되살린다', async (kind) => {
		const { h, inputs, middle, destination, activation, next, tick, only, destroyed } = await delayed(kind, 'waiting');
		const first = h.root.querySelector('.ph-stage');
		await next();
		await next();
		destination.resolve();
		await flush();
		if (kind !== 'cut') {
			await tick(16);
			await tick(1000);
		}
		only('c', kind === 'cut' ? 0 : 1);
		expect(first?.hasAttribute('inert')).toBe(true);
		expect(inputs.get('a')).toMatchObject({ phase: 'idle', time: 0.8 });
		middle.resolve();
		await passFrames(h);
		expect(destroyed).toEqual([]);
		const failed = expect(h.deck.ready()).rejects.toMatchObject({ name: 'ready-failed', message: expect.stringMatching(/third.*도착 준비 실패/) });
		activation.reject(new Error('도착 준비 실패'));
		await passFrames(h);
		await failed;
		only('a', 0.8);
		expect(h.root.querySelector('.ph-stage:not([inert])')).toBe(first);
		expect(destroyed).toEqual(['c']);
		expect(replies(h, 'stop-failed')).toEqual([expect.objectContaining({ at: 3 })]);
		h.send(key('ArrowLeft'));
		await passFrames(h);
		only('b', 2.25);
		await next();
		await tick(16);
		await tick(1000);
		await passFrames(h);
		only('c', 1);
		expect(stops(h.replies)).toEqual([expect.objectContaining({ at: 2 }), expect.objectContaining({ at: 3 })]);
		expect(destroyed).toEqual(['c', 'a']);
		expect(h.timers()).toEqual([]);
	});

	it.each(['성공', '취소', '닫기'] as const)('도착 대기를 끝낸다(%s). 남겨 둔 첫 무대는 다시 쓰거나 한 번만 거둔다', async (result) => {
		const { h, middle, destination, activation, next, only, destroyed } = await delayed('cut', 'waiting');
		await next();
		await next();
		destination.resolve();
		await flush();
		only('c', 0);
		expect(destroyed).toEqual([]);
		if (result === '닫기') h.close();
		if (result === '취소') h.send(key('Home'));
		if (result === '성공') activation.resolve();
		else activation.reject(new Error('옛 준비 거절'));
		await flush();
		expect(destroyed.filter((name) => name === 'a')).toHaveLength(result === '취소' ? 0 : 1);
		middle.resolve();
		await passFrames(h);
		if (result === '닫기') expect(h.root.childElementCount).toBe(0);
		else only(result === '성공' ? 'c' : 'a', 0);
		expect(replies(h, 'stop-failed')).toEqual([]);
		expect(h.timers()).toEqual([]);
	});

	it('도착 준비 한도에 닿으면 첫 무대를 거두고 뒤늦게 준비되어도 도착 무대를 유지한다', async () => {
		const { h, middle, destination, activation, next, only, destroyed } = await delayed('cut', 'waiting');
		await next();
		await next();
		destination.resolve();
		await flush();
		middle.resolve();
		await passFrames(h);
		only('c', 0);
		expect(destroyed).toEqual([]);
		const timeout = expect(h.deck.ready()).rejects.toMatchObject({ name: 'ready-timeout' });
		h.fire(15_000);
		await flush();
		await timeout;
		expect(destroyed).toEqual(['a']);
		activation.resolve();
		await passFrames(h);
		only('c', 0);
		expect(replies(h, 'stop-failed')).toHaveLength(1);
		expect(stops(h.replies)).toEqual([]);
		expect(h.timers()).toEqual([]);
	});

	it.each(['push', 'zoom', 'crossfade', 'fade', 'continue', 'unpaired'] as const)('%s 도중 두 청크를 받으면 그때의 시각으로 겹치고 다시 들어갈 수 있다', async (kind) => {
		const { h, inputs, middle, destination, next, tick, only } = await delayed(kind);
		await next();
		await next();
		destination.resolve();
		await tick(16);
		await tick(250);
		only('a', 0.8);
		expect(inputs.has('c')).toBe(false);
		middle.resolve();
		await flush();
		expect(inputs.get('b')).toMatchObject({ phase: 'leaving', time: 2.25 });
		expect(inputs.get('c')).toMatchObject({ phase: 'entering', time: 0.25 });
		expect(h.root.querySelector('.ph-stage:not([inert])')?.textContent).toContain('c:');
		h.send(key('ArrowLeft'));
		await passFrames(h);
		only('b', 2.25);
		await next();
		await tick(16);
		await tick(750);
		expect(inputs.get('b')).toMatchObject({ phase: 'leaving', time: 2.25 });
		expect(inputs.get('c')).toMatchObject({ phase: 'entering', time: 0.75 });
		await tick(250);
		await passFrames(h);
		only('c', 1);
		expect(stops(h.replies)).toEqual([{ type: 'stop', seq: 1, at: 2 }, { type: 'stop', seq: 1, at: 3 }]);
		expect(h.imported.filter((url) => url.endsWith('/c.js'))).toHaveLength(1);
		expect(h.timers()).toEqual([]);
	});

	it.each(['push', 'zoom', 'crossfade'] as const)('%s 로 겹친 뒤 나가는 장면의 첫 준비가 거절되면 도착 화면을 온전히 보인다', async (kind) => {
		const { h, middle, destination, outgoing, next, tick, only } = await delayed(kind, 'outgoing');
		await next();
		await next();
		destination.resolve();
		await tick(16);
		middle.resolve();
		await flush();
		await tick(250);
		const alone = () => {
			const shown = [...h.root.querySelectorAll<HTMLElement>(':scope > .ph-stage')].filter((stage) => stage.style.opacity !== '0');
			expect(shown).toHaveLength(1);
			expect(shown[0]?.textContent).toContain('c:');
			expect(shown[0]?.hasAttribute('inert')).toBe(false);
			expect([shown[0]?.style.opacity, shown[0]?.style.zIndex, shown[0]?.style.clipPath]).toEqual(['', '', '']);
			expect(shown[0]?.style.transform).toMatch(/^translate\([^)]*\) scale\([^)]*\)$/);
		};
		const failed = expect(h.deck.ready()).rejects.toMatchObject({ name: 'ready-failed', message: expect.stringMatching(/s2.*출발 준비 실패/) });
		outgoing.reject(new Error('출발 준비 실패'));
		await flush();
		alone();
		await tick(250);
		alone();
		await tick(500);
		await passFrames(h);
		await failed;
		only('c', 1);
		expect(replies(h, 'stop-failed')).toHaveLength(1);
		expect(h.timers()).toEqual([]);
	});

	it('겹친 두 장면이 모두 거절되면 마지막으로 제대로 보인 무대로 돌아간다', async () => {
		const { h, middle, destination, activation, outgoing, next, tick, only } = await delayed('push', 'both');
		await next();
		await next();
		destination.resolve();
		middle.resolve();
		await flush();
		await tick(16);
		await tick(250);
		outgoing.reject(new Error('출발 준비 실패'));
		await flush();
		const failed = expect(h.deck.ready()).rejects.toMatchObject({ name: 'ready-failed' });
		activation.reject(new Error('도착 준비 실패'));
		await flush();
		only('a', 0.8);
		await tick(1000);
		await passFrames(h);
		await failed;
		only('a', 0.8);
	});

	it.each(['출발', '도착'])('%s 청크 실패는 한 번 알리고 쓸 수 있는 화면의 입력을 유지한다', async (side) => {
		const { h, middle, destination, next, tick, only } = await delayed('zoom');
		await next();
		await next();
		const from = side === '출발';
		(from ? middle : destination).reject(new Error(side + ' 실패'));
		(from ? destination : middle).resolve();
		await flush();
		await tick(16);
		await tick(500);
		only('a', 0.8);
		const failed = expect(h.deck.ready()).rejects.toMatchObject({
			name: 'ready-failed', message: expect.stringMatching(from ? /s2.*출발 실패/ : /third.*도착 실패/)
		});
		await tick(500);
		await passFrames(h);
		await failed;
		if (from) only('c', 1);
		else only('a', 0.8);
		expect(replies(h, 'stop-failed')).toHaveLength(1);
		expect(stops(h.replies)).toEqual([]);
		expect(h.imported).toHaveLength(3);
		expect(h.timers()).toEqual([]);
	});

	it('도착만 받은 채 처음으로 취소하면 이웃 청크는 이어받고 도착 스타일은 거둔다', async () => {
		const { h, middle, destination, next, tick, only } = await delayed('push');
		await next();
		await next();
		destination.resolve();
		await tick(16);
		await tick(500);
		only('a', 0.8);
		expect(document.querySelector('link[data-scene-style="c"]')).not.toBeNull();
		h.send(key('Home'));
		await flush();
		expect(document.querySelector('link[data-scene-style="c"]')).toBeNull();
		middle.resolve();
		await passFrames(h);
		only('a', 0);
		expect(h.imported).toHaveLength(3);
		expect(stops(h.replies)).toEqual([{ type: 'stop', seq: 1, at: 0 }]);
		expect(h.timers()).toEqual([]);
	});

	it('출발 청크가 먼저 실패해도 늦은 도착 청크의 결과를 기다리고 도착 실패를 가리지 않는다', async () => {
		const { h, middle, destination, next, tick, only } = await delayed('push');
		await next();
		await next();
		middle.reject(new Error('출발 실패'));
		await tick(16);
		await tick(1000);
		only('a', 0.8);
		expect(replies(h, 'stop-failed')).toEqual([]);
		const failed = expect(h.deck.ready()).rejects.toMatchObject({
			name: 'ready-failed', message: expect.stringMatching(/third.*도착 실패/)
		});
		destination.reject(new Error('도착 실패'));
		await passFrames(h);
		await failed;
		only('a', 0.8);
		expect(replies(h, 'stop-failed')).toHaveLength(1);
	});

	it('도착 화면에서 이전과 다음을 연타한 뒤 출발 mount가 실패해도 보이던 화면은 밀려나지 않는다', async () => {
		const { h, middle, destination, next, tick, only } = await delayed('push', 'source');
		h.send(key('End'));
		destination.resolve();
		await flush();
		only('c', 0);
		h.send(key('ArrowLeft'));
		await next();
		await tick(16);
		middle.resolve();
		await tick(500);
		only('c', 0);
		const failed = expect(h.deck.ready()).rejects.toMatchObject({
			name: 'ready-failed', message: expect.stringMatching(/s2.*출발 mount 실패/)
		});
		await tick(500);
		await failed;
		only('c', 1);
		expect(replies(h, 'stop-failed')).toHaveLength(1);
	});

	it.each(['push', 'cut'] as const)('%s 도착 뒤의 출발 청크는 숨겨 올리고 도착을 한 번만 알린다', async (kind) => {
		const { h, middle, destination, next, tick, only } = await delayed(kind);
		await next();
		await next();
		destination.resolve();
		await flush();
		if (kind === 'push') {
			await tick(16);
			await tick(1000);
		}
		only('c', kind === 'push' ? 1 : 0);
		expect(stops(h.replies)).toEqual([]);
		middle.resolve();
		await passFrames(h);
		only('c', kind === 'push' ? 1 : 0);
		expect(stops(h.replies)).toEqual([{ type: 'stop', seq: 1, at: 3 }]);
		expect(h.imported).toHaveLength(3);
	});
});

describe('전환을 끝낸 뒤 다음 화면이 늦거나 실패한다', () => {
	it('컷 도착 ready 실패 뒤 머물던 시각과 입력을 되살린다', async () => {
		const { h, middle, destination, next, tick, only } = await delayed('cut', 'ready');
		middle.resolve();
		await passFrames(h);
		await next();
		await passFrames(h);
		await tick(16);
		await tick(1000);
		await tick(3750);
		only('b', 6);
		await next();
		const failed = expect(h.deck.ready()).rejects.toMatchObject({ name: 'ready-failed', message: expect.stringMatching(/third.*도착 ready 실패/) });
		destination.resolve();
		await passFrames(h);
		await failed;
		only('b', 6);
		await tick(500);
		only('b', 6);
		expect(replies(h, 'stop-failed')).toEqual([expect.objectContaining({ at: 3 })]);
	});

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

	it('되돌린 화면은 탭을 가렸다 돌아와 같은 장면이 다시 거절돼도 남는다', async () => {
		const { h, middle, destination, next, tick, only } = await delayed('cut', 'ready');
		middle.resolve();
		await passFrames(h);
		await next();
		await passFrames(h);
		await tick(16);
		await tick(1000);
		await tick(3750);
		await next();
		destination.resolve();
		await passFrames(h);
		only('b', 6);
		h.setHidden(true);
		await flush();
		h.setHidden(false);
		await passFrames(h);
		only('b', 6);
		expect(replies(h, 'stop-failed')).toHaveLength(2);
	});

	it.each(['push', 'zoom', 'crossfade', 'morph'] as const)('%s 도착 갱신이 여러 프레임 뒤 실패해도 숨기기 직전의 출발 입력을 복구한다', async (kind) => {
		const { h, inputs, activation, tick, only } = await leaveAtSix(kind);
		await tick(500);
		const time = kind === 'morph' ? 2.25 : 6;
		expect(inputs.get('b')).toMatchObject({ phase: 'leaving', time });
		await tick(500);
		await tick(250);
		expect(inputs.get('b')).toMatchObject({ phase: 'idle', time: 2.25 });
		const failed = expect(h.deck.ready()).rejects.toMatchObject({ name: 'ready-failed', message: expect.stringMatching(/third.*늦은 실패/) });
		activation.reject(new Error('늦은 실패'));
		await passFrames(h);
		await failed;
		only('b', time);
		await tick(500);
		only('b', time);
		expect(replies(h, 'stop-failed')).toEqual([expect.objectContaining({ at: 3 })]);
	});

	it('도착 갱신을 기다리다 이전과 다음을 연타하면 옛 거절이 새 무대를 되감지 않는다', async () => {
		const { h, inputs, activation, next, tick, only } = await leaveAtSix('push');
		await tick(1000);
		only('c', 1);
		h.send(key('ArrowLeft'));
		await next();
		await tick(16);
		await tick(500);
		activation.reject(new Error('옛 갱신 실패'));
		await flush();
		expect(inputs.get('b')).toMatchObject({ phase: 'leaving', time: 2.25 });
		expect(inputs.get('c')).toMatchObject({ phase: 'entering', time: 0.5 });
		await tick(500);
		await passFrames(h);
		only('c', 1);
		expect(replies(h, 'stop-failed')).toEqual([]);
		expect(stops(h.replies)).toEqual([expect.objectContaining({ at: 1 }), expect.objectContaining({ at: 3 })]);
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
