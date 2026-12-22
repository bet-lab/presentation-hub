import { describe, expect, it, vi } from 'vitest';
import type { Motion, Motions } from './animations.client.ts';
import {
	FLOW,
	GEN,
	abs,
	cleanup,
	deckMessage,
	deferred,
	fakeMotions,
	fakePlayback,
	fakeScene,
	flush,
	isUpdate,
	key,
	loadMessage,
	passFrames,
	start,
	stops,
	themeRoot,
	updatingScene,
	type Input
} from './deck-player-harness.client.ts';
import type { TimelineJson } from './ports.ts';

// 키로 정지 자리를 건너뛰는 일과, 같은 구간 안에서 옮길 때의 update 와 무대의 CSS 움직임. 가짜와 띄우기는 deck-player-harness.client.ts 에 있다.

/** FLOW 의 진행도. 자리 1 로 가는 동안은 0 에서 0.5 로 오르므로 출발 프레임(t = 0)의 진행도가 자리 0 의 것과 같다. 다른 자리는 그 자리의 진행도다 */
const SLOW_START = (timeline: TimelineJson, stop: number, t: number): number => (stop === 1 ? 0.5 * t : (timeline.stops[stop]?.progress ?? 0));

describe('key: 정지 자리 건너뛰기', () => {
	it('다음·앞·처음·끝 키로 정지 자리를 옮겨 그 자리의 기준 화면을 그리고, 덱의 seq 와 새 at 으로 stop 을 답한다', async () => {
		const h = start();
		h.send(deckMessage(7, { at: 0 }));
		await flush();
		const steps: [string, number, string][] = [
			['ArrowRight', 1, 'a:하나'],
			['ArrowDown', 2, 'b:둘'],
			['ArrowLeft', 1, 'a:하나'],
			['ArrowUp', 0, 'a:하나'],
			['Space', 1, 'a:하나'],
			['PageDown', 2, 'b:둘'],
			['PageUp', 1, 'a:하나'],
			['End', 2, 'b:둘'],
			['Home', 0, 'a:하나']
		];
		for (const [code, at, text] of steps) {
			h.send(key(code));
			await flush();
			expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 7, at });
			expect(themeRoot(h.root).textContent).toBe(text);
			expect(themeRoot(h.root).dataset.theme).toBe('brand');
		}
		expect(stops(h.replies)).toHaveLength(1 + steps.length);
		// 자리를 옮겨도 덱은 다시 펴지 않는다. 구간이 둘뿐이라 처음에 두 구간을 다 띄우고, 그 뒤로는 다시 올리지 않는다.
		// 지금 구간은 그 자리의 입력으로 update 하고, 다른 구간은 입력이 바뀔 때만(지금 구간에서 앞뒤 구간이 될 때) update 한다
		expect(h.expandCalls).toHaveLength(1);
		expect(h.mounts).toHaveLength(2);
		const A_HERE = ['a', 0.5, 0.8, 'active'];
		const A_FIRST = ['a', 0, 0, 'active'];
		const A_BEFORE = ['a', 0.5, 0.8, 'idle'];
		const B_HERE = ['b', 1, 2.25, 'active'];
		const B_NEXT = ['b', 1, 2.25, 'idle'];
		// 한 이동 안에서는 지금 구간을 먼저 그리고 앞뒤 구간을 그린다
		expect(h.updates.map((u) => (isUpdate(u) ? [u.label, u.input.progress, u.input.time, u.input.phase] : u))).toEqual([
			A_HERE,
			B_HERE,
			A_BEFORE,
			A_HERE,
			B_NEXT,
			A_FIRST,
			A_HERE,
			B_HERE,
			A_BEFORE,
			A_HERE,
			B_NEXT,
			B_HERE,
			A_BEFORE,
			A_FIRST,
			B_NEXT
		]);
	});

	it('끝에서 더 가는 키와 처음에서 더 돌아가는 키는 효과가 없어 답하지 않는다. 처음·끝 키는 그 자리에 있어도 다시 그려 답한다. shiftKey 는 이동을 바꾸지 않는다', async () => {
		const h = start();
		h.send(deckMessage(1, { at: 2 }));
		await flush();
		const updates = h.updates.length;
		h.send(key('ArrowRight'));
		await flush();
		// 효과가 없는 키는 그리지 않는다
		expect(h.updates).toHaveLength(updates);
		h.send(key('End', true));
		await flush();
		h.send(key('Home'));
		await flush();
		h.send(key('ArrowLeft', true));
		await flush();
		expect(h.replies).toEqual([
			{ type: 'stop', seq: 1, at: 2 },
			{ type: 'stop', seq: 1, at: 2 },
			{ type: 'stop', seq: 1, at: 0 }
		]);
		expect(themeRoot(h.root).textContent).toBe('a:하나');
		// 키는 모두 재생에 넣었다. 재생이 효과를 내지 않은 키(다음·앞)에는 답이 없다
		expect(h.playback.events.filter((e) => !('settled' in e))).toEqual([{ seek: 2 }, { next: true }, { last: true }, { first: true }, { prev: true }]);
	});

	it('모르는 code 와 꼴이 틀린 key 는 버린다. 덱이 없으면 key 와 theme 을 버린다', async () => {
		const h = start();
		h.send(key('ArrowRight'));
		h.send({ type: 'theme', theme: 'default' });
		await flush();
		expect(h.replies).toEqual([]);
		expect(h.mounts).toEqual([]);

		h.send(deckMessage(1, { at: 0 }));
		await flush();
		h.send(key('KeyA'));
		h.send(key('Enter'));
		h.send({ type: 'key', code: 'ArrowRight' });
		h.send({ type: 'key', code: 'ArrowRight', shiftKey: 'yes' });
		h.send({ type: 'key', code: 7, shiftKey: false });
		h.send({ type: 'theme', theme: '../evil' });
		await flush();
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 0 }]);
		// 지금 구간 a 와 다음 구간 b 를 한 번씩 올렸을 뿐이다
		expect(h.mounts).toHaveLength(2);
	});

	it('load 가 오거나 deck 이 거절되면 덱이 없어져 key 를 버린다', async () => {
		const h = start({
			chunks: {
				[abs(`${GEN}/scenes/a.js`)]: fakeScene('a'),
				[abs(`${GEN}/scenes/b.js`)]: fakeScene('b'),
				[abs(`${GEN}/scenes/c.js`)]: fakeScene('c')
			}
		});
		h.send(deckMessage(1, { at: 0 }));
		await flush();
		h.send(loadMessage(2, 'c'));
		await flush();
		h.send(key('ArrowRight'));
		await flush();
		expect(h.replies).toEqual([
			{ type: 'stop', seq: 1, at: 0 },
			{ type: 'mounted', seq: 2, scene: 'c' }
		]);

		h.send(deckMessage(3, { at: 0 }));
		await flush();
		h.send({ ...deckMessage(4), at: 'x' });
		h.send(key('ArrowRight'));
		await flush();
		expect(h.replies.slice(2)).toEqual([
			{ type: 'stop', seq: 3, at: 0 },
			{ type: 'deck-rejected', seq: 4, message: 'deck 메시지의 칸이 맞지 않다: at' }
		]);
	});

	it('자리를 그리는 사이 다음 key 가 오면 앞 자리는 답하지 않고 마지막 key 의 자리만 답한다. 커서는 key 마다 바로 옮긴다', async () => {
		const held = deferred<void>();
		const h = start({ styleLoaded: (link) => (link.href.endsWith('/a.css') ? held.promise : Promise.resolve()) });
		// 정지 자리 2(구간 1 의 장면 b)를 그리려면 앞 구간의 장면 a 도 올린다. a 의 스타일을 기다리는 사이 key 가 둘 온다.
		// 뒤 이동이 같은 a 의 스타일을 이어 기다린다
		h.send(deckMessage(1, { at: 2 }));
		await flush();
		h.send(key('ArrowLeft'));
		await flush();
		h.send(key('ArrowLeft'));
		await flush();
		held.resolve();
		await flush();
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 0 }]);
		expect(themeRoot(h.root).textContent).toBe('a:하나');
		// 첫 이동이 건 스타일 하나를 계속 쓴다
		expect(document.head.querySelectorAll('link[data-scene-style="a"]')).toHaveLength(1);
		// 첫 deck 은 지금 구간 b 를 a 를 기다리지 않고 올렸다. a 는 마지막 key 가 지금 구간으로 올렸다
		expect(h.mounts).toEqual([
			expect.objectContaining({ label: 'b', input: expect.objectContaining({ phase: 'active' }) }),
			expect.objectContaining({ label: 'a', input: expect.objectContaining({ progress: 0, time: 0, phase: 'active' }) })
		]);
	});

	it('그리던 자리가 stop-failed 여도 덱은 남아 key 로 다른 자리로 간다', async () => {
		const h = start();
		h.send(deckMessage(1, { at: 2, scenes: { a: { js: `${GEN}/scenes/a.js`, css: [] }, b: { js: `${GEN}/scenes/missing.js`, css: [] } } }));
		await flush();
		h.send(key('Home'));
		await flush();
		// 덱은 남아 처음 자리로 가서 a 를 그린다. 다음 구간 b 를 불러오지 못하니 그 이동도 b 의 까닭으로 stop-failed 다
		expect(h.replies).toEqual([
			{ type: 'stop-failed', seq: 1, at: 2, message: expect.stringContaining('없는 청크') },
			{ type: 'stop-failed', seq: 1, at: 0, message: expect.stringMatching(/앞뒤 구간 1\(장면 b\).*없는 청크/) }
		]);
		expect(themeRoot(h.root).textContent).toBe('a:하나');
	});
});

describe('같은 구간 안의 이동과 CSS 움직임', () => {
	it('같은 구간 안에서 옮기면 장면을 다시 올리지 않고 그 자리의 입력으로 update 한 뒤 stop 으로 답한다', async () => {
		const h = start();
		h.send(deckMessage(1, { at: 1 }));
		await flush();
		const before = themeRoot(h.root).querySelector('p');
		h.send(key('ArrowLeft'));
		await flush();
		expect(h.replies).toEqual([
			{ type: 'stop', seq: 1, at: 1 },
			{ type: 'stop', seq: 1, at: 0 }
		]);
		// 지금 구간 a 와 다음 구간 b 를 처음에 한 번씩 올렸고, 입력이 바뀐 a 만 update 한다
		expect(h.mounts).toHaveLength(2);
		expect(h.updates).toEqual([
			{
				label: 'a',
				input: {
					progress: 0,
					time: 0,
					props: { title: '하나' },
					phase: 'active',
					mode: 'edit',
					seed: 11,
					canvas: { width: 1280, height: 800 }
				}
			}
		]);
		// 처음 올린 요소가 그대로 있다(걸려 있던 CSS 움직임도 요소와 함께 남는다)
		expect(before?.isConnected).toBe(true);
		expect(themeRoot(h.root).querySelector('p')).toBe(before);
	});

	it('건 테마가 바뀌거나 새 deck 이 오면 구간을 다시 올리고, 구간만 바뀌면 띄워 둔 구간을 update 한다', async () => {
		const h = start();
		h.send(deckMessage(1, { at: 2 }));
		await flush();
		h.send(key('Home'));
		await flush();
		h.send({ type: 'theme', theme: 'default' });
		await flush();
		h.send(deckMessage(2, { at: 1 }));
		await flush();
		expect(stops(h.replies)).toEqual([
			{ type: 'stop', seq: 1, at: 2 },
			{ type: 'stop', seq: 1, at: 0 },
			{ type: 'stop', seq: 1, at: 0 },
			{ type: 'stop', seq: 2, at: 1 }
		]);
		// 처음 deck 이 두 구간을 올리고, 테마를 바꾸면 두 구간을 그 테마로, 새 deck 이 오면 그 덱의 테마로 다시 올린다
		expect(h.mounts.map((m) => (typeof m === 'object' && m !== null ? Reflect.get(m, 'theme') : null))).toEqual([
			'brand',
			'brand',
			'default',
			'default',
			'brand',
			'brand'
		]);
		// 구간 1 에서 구간 0 으로 간 Home 은 띄워 둔 두 구간을 update 한다(a 는 지금 구간으로, b 는 다음 구간으로)
		expect(h.updates.map((u) => (isUpdate(u) ? [u.label, u.input.phase] : u))).toEqual([
			['a', 'active'],
			['b', 'idle']
		]);
	});

	it('update 가 돌려준 약속이 끝난 뒤에 stop 으로 답한다. 그 사이 다음 key 가 오면 앞 자리는 답하지 않는다', async () => {
		const held = deferred<void>();
		const h = start({
			chunks: { [abs(`${GEN}/scenes/a.js`)]: updatingScene(() => held.promise), [abs(`${GEN}/scenes/b.js`)]: fakeScene('b') }
		});
		h.send(deckMessage(1, { at: 1 }));
		await flush();
		h.send(key('ArrowLeft'));
		await flush();
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 1 }]);
		h.send(key('End'));
		await flush();
		held.resolve();
		await flush();
		expect(h.replies).toEqual([
			{ type: 'stop', seq: 1, at: 1 },
			{ type: 'stop', seq: 1, at: 2 }
		]);
		expect(themeRoot(h.root).textContent).toBe('b:둘');
	});

	it('update 가 던지거나 거절하면 stop-failed 로 답하고 보던 그림을 둔다. 되돌리는 update 도 실패한 장면은 다음 key 에 새로 올린다', async () => {
		const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
		cleanup.push(() => errors.mockRestore());
		let next: () => void | Promise<void> = () => {
			throw new Error('update 가 던졌다');
		};
		const mounts: unknown[] = [];
		const h = start({ chunks: { [abs(`${GEN}/scenes/a.js`)]: updatingScene(() => next(), mounts), [abs(`${GEN}/scenes/b.js`)]: fakeScene('b') } });
		h.send(deckMessage(1, { at: 1 }));
		await flush();
		h.send(key('ArrowLeft'));
		await flush();
		expect(h.replies.slice(1)).toEqual([{ type: 'stop-failed', seq: 1, at: 0, message: 'update 가 던졌다' }]);
		// 되돌리는 update 까지 던져도 a 의 그림은 남는다. 이웃 b 는 숨어 있다
		const shown = (): unknown => [...h.root.children].map((stage) => [stage.textContent, stage.hasAttribute('inert')]).sort();
		expect(shown()).toEqual([['a:하나', false], ['b:둘', true]]);

		// 되돌리지 못한 장면은 같은 구간이어도 새로 올린다. 새로 올린 장면의 update 가 거절하면 같은 길로 답한다
		h.send(key('Home'));
		await flush();
		next = () => Promise.reject(new Error('update 가 거절했다'));
		h.send(deckMessage(2, { at: 1 }));
		await flush();
		h.send(key('ArrowLeft'));
		await flush();
		expect(h.replies.slice(2)).toEqual([
			{ type: 'stop', seq: 1, at: 0 },
			{ type: 'stop', seq: 2, at: 1 },
			{ type: 'stop-failed', seq: 2, at: 0, message: 'update 가 거절했다' }
		]);
		expect(mounts).toHaveLength(3);
		expect(shown()).toEqual([['a:하나', false], ['b:둘', true]]);
	});

	it('그만둔 update 가 늦게 거절해도 더 새 update 가 쓰는 장면을 거두지 않는다. 답은 마지막 자리의 stop 하나다', async () => {
		const first = deferred<void>();
		const second = deferred<void>();
		const pending = [first, second];
		const h = start({
			chunks: {
				[abs(`${GEN}/scenes/a.js`)]: updatingScene(() => pending.shift()?.promise),
				[abs(`${GEN}/scenes/b.js`)]: fakeScene('b')
			}
		});
		h.send(deckMessage(1, { at: 1 }));
		await flush();
		const before = themeRoot(h.root).querySelector('p');
		h.send(key('ArrowLeft'));
		await flush();
		// 같은 구간의 다른 자리로 간다(입력이 달라 다시 그린다)
		h.send(key('ArrowRight'));
		await flush();
		first.reject(new Error('앞 update 가 거절했다'));
		await flush();
		expect(before?.isConnected).toBe(true);
		expect(themeRoot(h.root).querySelector('p')).toBe(before);
		second.resolve();
		await flush();
		expect(h.replies).toEqual([
			{ type: 'stop', seq: 1, at: 1 },
			{ type: 'stop', seq: 1, at: 1 }
		]);
		expect(before?.isConnected).toBe(true);
	});

	it('더 새 update 가 이미 답한 뒤 그만둔 update 가 거절해도 장면은 남고 답은 더 가지 않는다', async () => {
		const first = deferred<void>();
		const pending: Array<Promise<void> | undefined> = [first.promise, undefined];
		const h = start({
			chunks: {
				[abs(`${GEN}/scenes/a.js`)]: updatingScene(() => pending.shift()),
				[abs(`${GEN}/scenes/b.js`)]: fakeScene('b')
			}
		});
		h.send(deckMessage(1, { at: 1 }));
		await flush();
		const before = themeRoot(h.root).querySelector('p');
		h.send(key('ArrowLeft'));
		await flush();
		// 같은 구간의 다른 자리로 간다(입력이 달라 다시 그린다)
		h.send(key('ArrowRight'));
		await flush();
		expect(h.replies).toEqual([
			{ type: 'stop', seq: 1, at: 1 },
			{ type: 'stop', seq: 1, at: 1 }
		]);
		first.reject(new Error('앞 update 가 거절했다'));
		await flush();
		expect(h.replies).toHaveLength(2);
		expect(before?.isConnected).toBe(true);
		expect(themeRoot(h.root).querySelector('p')).toBe(before);
	});

	it('그리다 만 update 가 있는 같은 자리로 다시 가면 다시 그리지 않고 그 update 를 이어 기다린다. 그 거절은 이어받은 이동의 실패다', async () => {
		const first = deferred<void>();
		let calls = 0;
		const h = start({
			chunks: {
				[abs(`${GEN}/scenes/a.js`)]: updatingScene(() => {
					calls += 1;
					return calls === 1 ? first.promise : undefined;
				}),
				[abs(`${GEN}/scenes/b.js`)]: fakeScene('b')
			}
		});
		h.send(deckMessage(1, { at: 1 }));
		await flush();
		h.send(key('ArrowLeft'));
		await flush();
		h.send(key('Home'));
		await flush();
		expect(calls).toBe(1);
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 1 }]);
		first.reject(new Error('앞 update 가 거절했다'));
		await flush();
		expect(h.replies).toEqual([
			{ type: 'stop', seq: 1, at: 1 },
			{ type: 'stop-failed', seq: 1, at: 0, message: '앞 update 가 거절했다' }
		]);
	});

	it('그리다 만 update 가 있는 자리에서 다음 키로 앞으로 가면 출발 프레임에서 다시 그린다. 앞 update 가 늦게 거절해도 장면은 남고 답은 도착 자리의 stop 이다', async () => {
		const first = deferred<void>();
		let calls = 0;
		const h = start({
			heldFrames: true,
			playback: fakePlayback({ flowing: true }),
			expandDeck: () => FLOW,
			moveProgress: SLOW_START,
			chunks: {
				[abs(`${GEN}/scenes/a.js`)]: updatingScene(() => {
					calls += 1;
					return calls === 1 ? first.promise : undefined;
				}),
				[abs(`${GEN}/scenes/b.js`)]: fakeScene('b')
			}
		});
		h.send(deckMessage(1, { at: 1 }));
		await passFrames(h);
		const before = themeRoot(h.root).querySelector('p');
		h.send(key('ArrowLeft'));
		await flush();
		// 자리 1 로 가는 출발 프레임의 입력(진행도 0, 시각 0)은 자리 0 의 입력과 같다
		h.send(key('ArrowRight'));
		await flush();
		first.reject(new Error('앞 update 가 거절했다'));
		await flush();
		expect(before?.isConnected).toBe(true);
		expect(themeRoot(h.root).querySelector('p')).toBe(before);
		for (const ms of [16, 16, 784]) {
			h.advance(ms);
			h.frame();
			await flush();
		}
		await passFrames(h);
		expect(calls).toBeGreaterThan(1);
		expect(h.replies).toEqual([
			{ type: 'stop', seq: 1, at: 1 },
			{ type: 'stop', seq: 1, at: 1 }
		]);
		expect(before?.isConnected).toBe(true);
		expect(themeRoot(h.root).querySelector('p')).toBe(before);
	});

	it('그리다 만 update 가 있는 자리에서 다음 키로 앞으로 가면 출발 프레임의 그리기가 끝난 때 지금 구간의 CSS 움직임이 흐른다(도착을 기다리지 않는다)', async () => {
		const first = deferred<void>();
		const later = deferred<void>();
		let calls = 0;
		let replies = (): number => 0;
		const fake = fakeMotions(() => replies());
		const h = start({
			heldFrames: true,
			playback: fakePlayback({ flowing: true }),
			expandDeck: () => FLOW,
			moveProgress: SLOW_START,
			motions: fake.motions,
			chunks: {
				[abs(`${GEN}/scenes/a.js`)]: updatingScene(() => {
					calls += 1;
					// 자리 0 의 그리기는 쥐고, 출발 프레임의 다시 그리기는 바로 끝나며, 가는 도중의 그리기는 도착할 때까지 쥔다
					if (calls === 1) return first.promise;
					return calls === 2 ? undefined : later.promise;
				}),
				[abs(`${GEN}/scenes/b.js`)]: fakeScene('b')
			}
		});
		replies = () => h.replies.length;
		h.send(deckMessage(1, { at: 1 }));
		await passFrames(h);
		h.send(key('ArrowLeft'));
		await flush();
		h.send(key('ArrowRight'));
		await flush();
		first.resolve();
		await flush();
		const plays = (): unknown[] => fake.log.filter((entry) => typeof entry === 'object' && entry !== null && 'spin' in entry && entry.spin === 'play');
		expect(plays()).toEqual([{ spin: 'play', replies: 1 }]);
		for (const ms of [16, 16, 784]) {
			h.advance(ms);
			h.frame();
			await flush();
		}
		later.resolve();
		await passFrames(h);
		expect(h.replies).toEqual([
			{ type: 'stop', seq: 1, at: 1 },
			{ type: 'stop', seq: 1, at: 1 }
		]);
		// 흐르기 시작한 것은 도착 답 앞이고, 그 이동에서 한 번이다
		expect(plays()).toEqual([{ spin: 'play', replies: 1 }]);
	});

	it('그리다 만 update 가 있는 자리에서 앞으로 가기 시작한 직후 다시 그 자리로 건너뛰면, 그 건너뛰기는 처음의 그리다 만 update 를 기다린다', async () => {
		const first = deferred<void>();
		let calls = 0;
		const h = start({
			heldFrames: true,
			playback: fakePlayback({ flowing: true }),
			expandDeck: () => FLOW,
			moveProgress: SLOW_START,
			chunks: {
				[abs(`${GEN}/scenes/a.js`)]: updatingScene(() => {
					calls += 1;
					return calls === 1 ? first.promise : undefined;
				}),
				[abs(`${GEN}/scenes/b.js`)]: fakeScene('b')
			}
		});
		h.send(deckMessage(1, { at: 1 }));
		await passFrames(h);
		h.send(key('ArrowLeft'));
		await flush();
		// 출발 프레임에서 같은 입력으로 다시 그린 것은 바로 끝난다. 첫 tick 전에 처음 자리로 건너뛴다
		h.send(key('ArrowRight'));
		await flush();
		expect(calls).toBe(2);
		h.send(key('Home'));
		await passFrames(h);
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 1 }]);
		first.resolve();
		await passFrames(h);
		expect(h.replies).toEqual([
			{ type: 'stop', seq: 1, at: 1 },
			{ type: 'stop', seq: 1, at: 0 }
		]);
	});

	it('그 그리다 만 update 가 거절하면, 같은 입력을 다시 그린 더 새 update 가 대신한 거절이라 그 건너뛰기는 장면을 둔 채 stop 으로 답한다', async () => {
		const first = deferred<void>();
		let calls = 0;
		const h = start({
			heldFrames: true,
			playback: fakePlayback({ flowing: true }),
			expandDeck: () => FLOW,
			moveProgress: SLOW_START,
			chunks: {
				[abs(`${GEN}/scenes/a.js`)]: updatingScene(() => {
					calls += 1;
					return calls === 1 ? first.promise : undefined;
				}),
				[abs(`${GEN}/scenes/b.js`)]: fakeScene('b')
			}
		});
		h.send(deckMessage(1, { at: 1 }));
		await passFrames(h);
		const before = themeRoot(h.root).querySelector('p');
		h.send(key('ArrowLeft'));
		await flush();
		h.send(key('ArrowRight'));
		await flush();
		h.send(key('Home'));
		await passFrames(h);
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 1 }]);
		first.reject(new Error('앞 update 가 거절했다'));
		await passFrames(h);
		expect(h.replies).toEqual([
			{ type: 'stop', seq: 1, at: 1 },
			{ type: 'stop', seq: 1, at: 0 }
		]);
		expect(calls).toBe(2);
		expect(before?.isConnected).toBe(true);
		expect(themeRoot(h.root).querySelector('p')).toBe(before);
	});

	it('update 를 기다리는 사이 다른 구간으로 옮기고 그만둔 update 가 늦게 거절해도 앞 구간을 거두지 않는다. 답은 새 자리의 stop 이다', async () => {
		const first = deferred<void>();
		const second = deferred<void>();
		const pending = [first, second];
		const h = start({
			chunks: {
				[abs(`${GEN}/scenes/a.js`)]: updatingScene(() => pending.shift()?.promise),
				[abs(`${GEN}/scenes/b.js`)]: fakeScene('b')
			}
		});
		h.send(deckMessage(1, { at: 1 }));
		await flush();
		const before = themeRoot(h.root).querySelector('p');
		h.send(key('ArrowLeft'));
		await flush();
		// 구간 1 로 가면 a 는 앞 구간이 되어 그 입력으로 update 한다(second). 새 자리는 그 약속까지 기다린다
		h.send(key('End'));
		await flush();
		first.reject(new Error('앞 update 가 거절했다'));
		await flush();
		expect(before?.isConnected).toBe(true);
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 1 }]);
		second.resolve();
		await flush();
		expect(h.replies).toEqual([
			{ type: 'stop', seq: 1, at: 1 },
			{ type: 'stop', seq: 1, at: 2 }
		]);
		expect(themeRoot(h.root).textContent).toBe('b:둘');
		// a 는 앞 구간으로 숨겨 둔다
		expect(before?.isConnected).toBe(true);
	});

	it('정지 자리를 다 그린 뒤 stop 답 앞에서 무대의 CSS 움직임을 그 자리의 기준 시각으로 맞춘다. 올릴 때와 update 할 때 모두다', async () => {
		let replies = (): number => 0;
		const fake = fakeMotions(() => replies());
		const h = start({ motions: fake.motions });
		replies = () => h.replies.length;
		h.send(deckMessage(1, { at: 1 }));
		await flush();
		h.send(key('ArrowLeft'));
		await flush();
		h.send(key('End'));
		await flush();
		// 자리 1 에 a(0.8초)를 올리며 다음 구간 b(2.25초)를 함께 올리고, 자리 0(0초)으로 a 를 update 하고, 자리 2 로 가며 a(앞 구간의
		// 마지막 자리 0.8초)와 b(2.25초)를 update 했다. 구간마다 그 구간의 시각으로 맞추고, 맞춘 때는 저마다 그 자리의 stop 앞이다
		const held = (ms: number, replied: number) => [
			{ spin: 'pause', replies: replied },
			{ spin: `currentTime=${ms}`, replies: replied },
			{ hover: 'finish', replies: replied }
		];
		// 한 이동 안에서는 지금 구간을 먼저 맞춘다(자리 2 에서는 b 다음에 a)
		expect(fake.log).toEqual([...held(800, 0), ...held(2250, 0), ...held(0, 1), ...held(2250, 2), ...held(800, 2)]);
		expect(stops(h.replies)).toHaveLength(3);
		// 무대 뿌리 안(장면을 올린 테마 뿌리)의 움직임이다. 같은 구간의 update 는 같은 뿌리를 본다. 움직임 목록은 맞출 때뿐 아니라 구간을
		// 올리거나 update 할 때마다도 읽으므로(본 것을 기억한다), 읽은 뿌리가 그 둘뿐인지를 본다
		const [aRoot, bRoot] = fake.roots;
		expect(aRoot).not.toBe(bRoot);
		expect(fake.roots.every((r) => r === aRoot || r === bRoot)).toBe(true);
		expect(bRoot).toBe(themeRoot(h.root));
		// a 는 앞 구간으로 숨겨 둔다
		expect(aRoot?.isConnected).toBe(true);
	});

	it('장면의 준비 약속이 끝나기 전에는 움직임을 맞추지 않고, load 는 움직임을 맞추지 않는다', async () => {
		const ready = deferred<void>();
		const fake = fakeMotions(() => 0);
		const h = start({
			motions: fake.motions,
			chunks: {
				[abs(`${GEN}/scenes/a.js`)]: {
					...fakeScene('a'),
					mount: (target: HTMLElement, input: Input) => ({ ...fakeScene('a').mount(target, input), ready: ready.promise })
				},
				// 다음 구간 b 도 같은 준비 약속을 쥔다
				[abs(`${GEN}/scenes/b.js`)]: {
					...fakeScene('b'),
					mount: (target: HTMLElement, input: Input) => ({ ...fakeScene('b').mount(target, input), ready: ready.promise })
				},
				[abs(`${GEN}/scenes/c.js`)]: fakeScene('c')
			}
		});
		h.send(deckMessage(1, { at: 1 }));
		await flush();
		expect(fake.log).toEqual([]);
		expect(h.replies).toEqual([]);
		ready.resolve();
		await flush();
		// a 와 b 를 저마다 맞췄다
		expect(fake.log).toHaveLength(6);
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 1 }]);

		h.send(loadMessage(2, 'c'));
		await flush();
		expect(h.replies.at(-1)).toEqual({ type: 'mounted', seq: 2, scene: 'c' });
		expect(fake.log).toHaveLength(6);
	});

	it('앞으로 가는 이동은 지금 구간에서 엔진이 멈춘 @keyframes 애니메이션만 다시 흐르게 하고, 장면이 멈춰 둔 것은 멈춘 채 둔다. 건너뛰면 다시 멈춘다', async () => {
		const log: string[] = [];
		const byRoot = new Map<HTMLElement, Motion[]>();
		// 장면마다 흐르는 spin 과 장면이 멈춰 둔 still 이 있다. 적을 때 그 무대 뿌리가 그린 장면의 이름(a, b)을 붙인다
		const motions = (root: HTMLElement): Motions => {
			const label = (root.textContent ?? '').slice(0, 1);
			const named = (name: string, state: AnimationPlayState): Motion => {
				let playState = state;
				return {
					get currentTime() {
						return null;
					},
					set currentTime(value) {
						log.push(`${label}:${name}.currentTime=${String(value)}`);
					},
					get playState() {
						return playState;
					},
					pause: () => {
						playState = 'paused';
						log.push(`${label}:${name}.pause`);
					},
					play: () => {
						playState = 'running';
						log.push(`${label}:${name}.play`);
					},
					finish: () => log.push(`${label}:${name}.finish`)
				};
			};
			const own = byRoot.get(root) ?? [named('spin', 'running'), named('still', 'paused')];
			byRoot.set(root, own);
			return { list: () => own, isKeyframes: () => true, isTransition: () => false };
		};
		// 다음 키가 실제 재생처럼 떠나는 자리의 기준 시각에서 흐르기 시작하는 프레임을 내게 한다
		const h = start({ motions, heldFrames: true, playback: fakePlayback({ flowing: true }) });
		/** label 의 장면에 적힌 것을 꺼낸다(꺼낸 것은 log 에서 뺀다) */
		const take = (label: string): string[] => {
			const mine = (line: string): boolean => line.startsWith(`${label}:`);
			const lines = log.filter(mine);
			const rest = log.filter((line) => !mine(line));
			log.splice(0, log.length, ...rest);
			return lines;
		};
		h.send(deckMessage(1, { at: 0 }));
		await passFrames(h);
		expect(take('a')).toEqual(['a:spin.pause', 'a:spin.currentTime=0', 'a:still.currentTime=0']);
		// 다음 키: 같은 구간 안에서 앞으로 간다. 엔진이 멈춘 spin 만 멈춰 둔 그 시각에서 다시 흐른다(시각을 다시 넣지 않는다)
		h.send(key('ArrowRight'));
		await flush();
		expect(take('a')).toEqual(['a:spin.play']);
		// 처음 키: 건너뛰어 다시 기준 시각에 멈춘다
		h.send(key('Home'));
		await passFrames(h);
		expect(take('a')).toEqual(['a:spin.pause', 'a:spin.currentTime=0', 'a:still.currentTime=0']);
		h.send(key('ArrowRight'));
		await flush();
		expect(take('a')).toEqual(['a:spin.play']);
		// 다음 구간 b 는 숨겨 띄운 채 그 기준 시각에 멈춰 있다(다시 흐르게 하지 않는다)
		expect(take('b')).toEqual(['b:spin.pause', 'b:spin.currentTime=2250', 'b:still.currentTime=2250']);
		// 답은 건너뛰어 선 자리 0 의 것 둘이다(가는 중인 이동은 아직 닿지 않았다)
		expect(stops(h.replies)).toEqual([
			{ type: 'stop', seq: 1, at: 0 },
			{ type: 'stop', seq: 1, at: 0 }
		]);
	});
});
