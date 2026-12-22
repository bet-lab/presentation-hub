import { describe, expect, it, vi } from 'vitest';
import {
	FLOW,
	GEN,
	PLAN,
	abs,
	cleanup,
	deckMessage,
	deferred,
	entering,
	fakePlayback,
	fakeScene,
	flush,
	key,
	labelledMotions,
	passFrames,
	start,
	themeRoot,
	type Harness,
	type Input
} from './deck-player-harness.client.ts';
import type { TimelineJson } from './ports.ts';

// 이미 제대로 보인 구간이 뒤늦게 실패할 때 관객이 보는 화면. 구간을 거두어 화면을 비우지 않고 마지막으로 그리기를 마친 입력에 세운다.
// 가짜와 띄우기는 deck-player-harness.client.ts 에 있다.

const url = (scene: string): string => abs(`${GEN}/scenes/${scene}.js`);

/** 그린 입력의 진행도와 시각을 글로 적는 장면. 글을 먼저 바꾼 뒤 answer 를 불러, 그리다 만 화면도 흉내 낸다 */
const paintingScene = (label: string, answer: (input: Input, nth: number) => void | Promise<void>, ready?: Promise<void>) => {
	let updates = 0;
	return {
		scene: { id: label, version: 1 },
		configureMedia: () => {},
		mount: (target: HTMLElement, input: Input) => {
			const p = target.ownerDocument.createElement('p');
			const paint = (next: Input): void => {
				p.textContent = `${label} ${next.progress} ${next.time}`;
			};
			paint(input);
			target.append(p);
			return {
				...(ready === undefined ? {} : { ready }),
				update: (next: Input) => {
					paint(next);
					updates += 1;
					return answer(next, updates);
				},
				destroy: () => p.remove()
			};
		}
	};
};

const shownText = (h: Harness): string | null => themeRoot(h.root).textContent;

/** 구간 셋에 자리가 하나씩 있고, 다음으로 가면 바로 닿는 덱 */
const THREE: TimelineJson = {
	...PLAN,
	segments: PLAN.segments.slice(0, 1).flatMap((segment) =>
		['a', 'b', 'c'].map((scene, i) => ({ ...segment, id: `s${i + 1}`, scene, props: { title: scene } }))
	),
	stops: [0, 1, 2].map((segment) => ({ segment, progress: 0, at: segment, dur: 0, ease: 'ease-in-out', autoAfter: null, pageFrame: null }))
};
const THREE_SCENES = Object.fromEntries(['a', 'b', 'c'].map((id) => [id, { js: `${GEN}/scenes/${id}.js`, css: [] }]));

describe('이미 보인 화면은 뒤늦은 실패로 비지 않는다', () => {
	it.each(['ArrowRight', 'ArrowLeft'] as const)('%s 로 같은 구간의 다른 자리로 가다 update 가 실패하면, 떠나던 자리의 입력으로 다시 그려 남긴다', async (code) => {
		for (const how of ['던짐', '거절'] as const) {
			const from = code === 'ArrowRight' ? 0 : 1;
			const target = from === 0 ? 0.5 : 0;
			const scene = paintingScene('a', (input) => {
				if (input.progress !== target) return undefined;
				if (how === '던짐') throw new Error('그 자리를 그리지 못한다');
				return Promise.reject(new Error('그 자리를 그리지 못한다'));
			});
			const h = start({ chunks: { [url('a')]: scene, [url('b')]: fakeScene('b') } });
			h.send(deckMessage(1, { at: from }));
			await flush();
			const stage = themeRoot(h.root);
			const before = shownText(h);
			h.send(key(code));
			await flush();
			expect(h.replies.at(-1)).toMatchObject({ type: 'stop-failed', at: 1 - from, message: '그 자리를 그리지 못한다' });
			expect(themeRoot(h.root)).toBe(stage);
			expect(shownText(h)).toBe(before);
			h.close();
		}
	});

	it('연타로 닿은 장면의 첫 그리기가 보류된 사이 다음 프레임이 그려졌으면, 첫 그리기가 나중에 거절돼도 그 화면이 남는다', async () => {
		const first = deferred<void>();
		let arrived = 0;
		const h = start({
			heldFrames: true,
			playback: fakePlayback({ flowing: true }),
			expandDeck: () => THREE,
			chunks: {
				[url('a')]: fakeScene('a'),
				// 지나가는 b 는 그림을 내지 못했다. 되돌릴 무대는 이웃이 아닌 a 다
				[url('b')]: paintingScene('b', () => undefined, new Promise<void>(() => {})),
				[url('c')]: paintingScene('c', (input) => (input.phase === 'active' && ++arrived === 1 ? first.promise : undefined))
			}
		});
		h.send(deckMessage(1, { at: 0, scenes: THREE_SCENES }));
		await passFrames(h);
		h.send(key('ArrowRight'));
		await flush();
		h.send(key('ArrowRight'));
		await flush();
		// 첫 프레임이 때를 잡고 그다음 프레임부터 시각이 흐른다
		for (let i = 0; i < 2; i++) {
			h.advance(100);
			h.frame();
			await flush();
		}
		expect(arrived).toBeGreaterThan(1);
		const last = shownText(h);
		expect(last).toMatch(/^c /);
		first.reject(new Error('첫 그리기가 늦게 거절했다'));
		await flush();
		expect(shownText(h)).toBe(last);
		h.advance(100);
		h.frame();
		await flush();
		// 실패한 이동의 뒤 프레임은 남긴 화면을 움직이지 않는다
		expect(shownText(h)).toBe(last);
		expect(h.replies.at(-1)).toMatchObject({ type: 'stop-failed', at: 2, message: '첫 그리기가 늦게 거절했다' });
	});

	it('실패한 장면을 되돌려 세운 뒤 다음으로 가면 그 이동은 정상으로 닿는다', async () => {
		const h = start({
			chunks: {
				[url('a')]: paintingScene('a', (input) => {
					if (input.phase === 'active' && input.progress === 0.5) throw new Error('그 자리를 그리지 못한다');
				}),
				[url('b')]: fakeScene('b')
			}
		});
		h.send(deckMessage(1, { at: 0 }));
		await flush();
		h.send(key('ArrowRight'));
		await flush();
		h.send(key('ArrowRight'));
		await flush();
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 1, at: 2 });
		expect(shownText(h)).toBe('b:둘');
	});

	it('흐르던 장면을 떠나자마자 도착 장면이 던지면, 남긴 장면의 CSS 움직임을 보던 시각에 멈춘다', async () => {
		const m = labelledMotions();
		const h = start({
			heldFrames: true,
			playback: fakePlayback({ flowing: true }),
			expandDeck: () => FLOW_CUT,
			motions: m.motions,
			chunks: {
				[url('a')]: paintingScene('a', () => undefined),
				[url('b')]: paintingScene('b', (input) => {
					if (input.phase === 'active') throw new Error('도착을 그리지 못한다');
				})
			}
		});
		h.send(deckMessage(1, { at: 0 }));
		await passFrames(h);
		h.send(key('ArrowRight'));
		await flush();
		for (const ms of [16, 400, 500]) {
			h.advance(ms);
			h.frame();
			await flush();
		}
		expect(m.take('a').at(-1)).toBe('a:spin.play');
		const seen = shownText(h);
		const time = h.playback.frames.at(-1)?.time ?? Number.NaN;
		h.send(key('ArrowRight'));
		await flush();
		expect(shownText(h)).toBe(seen);
		expect(m.take('a')).toEqual(['a:spin.pause', `a:spin.currentTime=${time * 1000}`, `a:still.currentTime=${time * 1000}`]);
	});

	it('되돌리는 그리기까지 실패한 무대는 그림만 남기고, 이웃으로 물러날 때 새로 올린다', async () => {
		const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
		cleanup.push(() => errors.mockRestore());
		let broken = false;
		const mounts: unknown[] = [];
		const a = paintingScene('a', () => {
			if (broken) throw new Error('더는 그리지 못한다');
		});
		const h = start({
			chunks: {
				[url('a')]: { ...a, mount: (target: HTMLElement, input: Input) => {
					mounts.push(input);
					broken = false;
					return a.mount(target, input);
				} },
				[url('b')]: fakeScene('b')
			}
		});
		h.send(deckMessage(1, { at: 0 }));
		await flush();
		broken = true;
		h.send(key('ArrowRight'));
		await flush();
		expect(shownText(h)).toMatch(/^a /);
		expect(errors).toHaveBeenCalledWith(expect.stringContaining('구간 0'), expect.anything());
		expect(mounts).toHaveLength(1);
		h.send(key('ArrowRight'));
		await flush();
		expect(shownText(h)).toBe('b:둘');
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 1, at: 2 });
		expect(mounts).toHaveLength(2);
	});

	it('더 그리지 못하는 화면이 떠 있을 때 다음 장면을 올리다 던져도 그 화면이 남고, 다음이 올라오면 그때 거둔다', async () => {
		const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
		cleanup.push(() => errors.mockRestore());
		let broken = false;
		let refuse = true;
		const c = fakeScene('c');
		const h = start({
			expandDeck: () => THREE,
			chunks: {
				[url('a')]: fakeScene('a'),
				[url('b')]: paintingScene('b', () => {
					if (broken) throw new Error('더는 그리지 못한다');
				}),
				[url('c')]: { ...c, mount: (target: HTMLElement, input: Input) => {
					if (refuse) throw new Error('c 를 올리지 못한다');
					return c.mount(target, input);
				} }
			}
		});
		h.send(deckMessage(1, { at: 1, scenes: THREE_SCENES }));
		await flush();
		const stage = themeRoot(h.root);
		broken = true;
		for (const message of ['c 를 올리지 못한다', 'c 를 올리지 못한다']) {
			h.send(key('ArrowRight'));
			await flush();
			expect(h.replies.at(-1)).toMatchObject({ type: 'stop-failed', at: 2, message });
			expect(themeRoot(h.root)).toBe(stage);
			h.send(key('ArrowLeft'));
			await flush();
			expect(themeRoot(h.root).textContent).toMatch(/^b /);
		}
		refuse = false;
		h.send(key('ArrowRight'));
		await flush();
		expect(shownText(h)).toBe('c:c');
	});

	it('나가는 장면이 전환 도중에 실패한 뒤 도착 장면의 준비도 거절되면, 나간 장면의 마지막 그림으로 돌아온다', async () => {
		const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
		cleanup.push(() => errors.mockRestore());
		const arrival = deferred<void>();
		const h = start({
			heldFrames: true,
			playback: fakePlayback({ flowing: true }),
			expandDeck: () => FLOW,
			chunks: {
				[url('a')]: paintingScene('a', (input) => (input.phase === 'leaving' ? Promise.reject(new Error('나가는 그림이 거절됐다')) : undefined)),
				[url('b')]: paintingScene('b', () => undefined, arrival.promise)
			}
		});
		h.send(deckMessage(1, { at: 1 }));
		await flush();
		h.send(key('ArrowRight'));
		await flush();
		for (const ms of [16, 300]) {
			h.advance(ms);
			h.frame();
			await flush();
		}
		// 겹치던 짝을 잃은 b 가 바로 화면을 채운다
		expect(shownText(h)).toMatch(/^b /);
		expect(h.root.querySelectorAll('.ph-stage[inert]')).toHaveLength(1);
		arrival.reject(new Error('도착 준비가 거절됐다'));
		await flush();
		expect(shownText(h)).toMatch(/^a 0.5 /);
	});

	it('첫 화면이 나오기 전에 넘겨 첫 그리기부터 두 장면이 겹쳤어도, 도착이 거절되면 나가던 장면이 화면을 채운다', async () => {
		const [origin, arrival] = [deferred<void>(), deferred<void>()];
		const h = start({
			heldFrames: true,
			playback: fakePlayback({ flowing: true }),
			expandDeck: () => entering({ kind: 'crossfade' }),
			chunk: (at, real) => (at === url('a') ? origin.promise.then(() => real) : undefined),
			chunks: {
				[url('a')]: paintingScene('a', () => undefined),
				[url('b')]: paintingScene('b', () => undefined, arrival.promise)
			}
		});
		h.send(deckMessage(1, { at: 1 }));
		await flush();
		h.send(key('ArrowRight'));
		await flush();
		origin.resolve();
		await flush();
		for (const ms of [16, 100]) {
			h.advance(ms);
			h.frame();
			await flush();
		}
		const stage = (label: string) => [...h.root.querySelectorAll<HTMLElement>('.ph-stage')].find((el) => el.textContent?.startsWith(label));
		// 두 장면이 겹쳐 있다. 나가는 장면은 입력을 받지 않는다
		expect(stage('a')?.hasAttribute('inert')).toBe(true);
		expect(stage('b')).toBeDefined();
		arrival.reject(new Error('도착 준비가 거절됐다'));
		await flush();
		const alone = (): void => {
			expect(stage('b')).toBeUndefined();
			expect(stage('a')?.hasAttribute('inert')).toBe(false);
			expect(stage('a')?.style.opacity).toBe('');
		};
		alone();
		// 실패 답은 이동이 닿을 때 나간다. 그 뒤에도 화면은 그대로다
		h.advance(1000);
		await passFrames(h);
		expect(h.replies).toMatchObject([{ type: 'stop-failed', seq: 1, at: 2, message: '도착 준비가 거절됐다' }]);
		alone();
	});
});

/** FLOW 에서 구간 b 로 바로 자르는 덱 */
const FLOW_CUT: TimelineJson = { ...FLOW, stops: FLOW.stops.map((stop) => (stop.segment === 1 ? { ...stop, dur: 0 } : stop)) };
