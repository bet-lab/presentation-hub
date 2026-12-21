import { describe, expect, it } from 'vitest';
import { FONT, GEN, abs, deckMessage, deferred, fakeScene, flush, isUpdate, key, start, themeLinks } from './deck-player-harness.client.ts';

// 그리기 전의 불러오기(구간의 장면 청크와 장면 스타일, 테마 스타일)의 한도. 준비됨의 한도는 그린 뒤부터 세므로, 지금 구간을 그리지
// 못하게 막는 불러오기는 따로 한도를 둔다. 가짜와 띄우기는 deck-player-harness.client.ts 에 있다.

/** 무대에 놓인 구간의 글, 놓인 차례 */
const staged = (root: HTMLElement): (string | null)[] => [...root.children].map((stage) => stage.textContent);
/** 문서에 걸린 장면 스타일의 장면 이름 */
const sceneLinks = (): (string | undefined)[] =>
	[...document.head.querySelectorAll<HTMLLinkElement>('link[data-scene-style]')].map((link) => link.dataset.sceneStyle);

describe('그리기 전 불러오기의 한도', () => {
	it('같은 구간에서 이동하다 다음 구간에 들어가도 기다리던 청크와 스타일은 처음 것 하나씩만 쓴다', async () => {
		const chunk = deferred<void>();
		const style = deferred<void>();
		let requests = 0;
		const h = start({
			chunk: (url, real) => {
				if (!url.endsWith('/b.js')) return;
				requests++;
				return chunk.promise.then(() => real);
			},
			styleLoaded: (link) => link.dataset.sceneStyle === 'b' ? style.promise : Promise.resolve()
		});
		h.send(deckMessage(1, { at: 0, scenes: {
			a: { js: `${GEN}/scenes/a.js`, css: [] },
			b: { js: `${GEN}/scenes/b.js`, css: [`${GEN}/assets/b.css`] }
		} }));
		await flush();
		h.send(key('ArrowRight'));
		await flush();
		chunk.resolve();
		await flush();
		const link = document.head.querySelector('link[data-scene-style="b"]');
		expect(link).not.toBeNull();
		h.send(key('ArrowRight'));
		await flush();
		expect(document.head.querySelector('link[data-scene-style="b"]')).toBe(link);
		expect(requests).toBe(1);
		expect(h.replies).toEqual([]);
		style.resolve();
		await flush();
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 2 }]);
		expect(h.mounts.filter(isUpdate).filter((item) => item.label === 'b')).toEqual([
			expect.objectContaining({ input: expect.objectContaining({ phase: 'active', time: 2.25 }) })
		]);
		expect(h.timers()).toEqual([]);
	});

	it('지금 구간의 청크가 15초 안에 오지 않으면 stop-failed 로 한 번 답하고, 늦게 온 청크는 화면도 스타일도 답도 바꾸지 않는다', async () => {
		const held = deferred<void>();
		const h = start({ chunk: (url, real) => (url.endsWith('/scenes/a.js') ? held.promise.then(() => real) : undefined) });
		h.send(deckMessage(1, { at: 0 }));
		await flush();
		expect(h.replies).toEqual([]);
		// 한도는 불러오기마다 하나다(a, b). 다 불러온 b 의 한도는 거뒀다. 준비됨의 한도는 그린 뒤에 세므로 아직 없다
		expect(h.timers()).toEqual([15_000]);
		h.fire(15_000);
		await flush();
		expect(h.replies).toEqual([{ type: 'stop-failed', seq: 1, at: 0, message: expect.stringMatching(/장면 a.*15초 안에 불러오지 못했다/) }]);
		// 지금 구간을 불러오지 못했으면 화면을 바꾸지 않는다
		expect(staged(h.root)).toEqual([]);
		expect(sceneLinks()).toEqual([]);
		expect(h.timers()).toEqual([]);
		held.resolve();
		await flush();
		expect(h.replies).toHaveLength(1);
		expect(staged(h.root)).toEqual([]);
		expect(sceneLinks()).toEqual([]);
		expect(h.mounts).toEqual([]);
	});

	it('지금 구간의 장면 스타일이 15초 안에 읽히지 않으면 stop-failed 로 한 번 답하고 건 스타일을 떼며, 늦게 읽혀도 다시 걸지 않는다', async () => {
		const held = deferred<void>();
		const h = start({ styleLoaded: (link) => (link.dataset.sceneStyle === 'a' ? held.promise : Promise.resolve()) });
		h.send(deckMessage(1, { at: 0 }));
		await flush();
		expect(h.replies).toEqual([]);
		expect(sceneLinks()).toEqual(['a']);
		expect(h.timers()).toEqual([15_000]);
		h.fire(15_000);
		await flush();
		expect(h.replies).toEqual([{ type: 'stop-failed', seq: 1, at: 0, message: expect.stringMatching(/장면 a.*15초 안에 불러오지 못했다/) }]);
		expect(staged(h.root)).toEqual([]);
		expect(sceneLinks()).toEqual([]);
		held.resolve();
		await flush();
		expect(h.replies).toHaveLength(1);
		expect(staged(h.root)).toEqual([]);
		expect(sceneLinks()).toEqual([]);
		expect(h.mounts).toEqual([]);
		expect(h.timers()).toEqual([]);
	});

	it('테마 스타일이 15초 안에 읽히지 않으면 stop-failed 로 한 번 답하고 건 스타일을 떼며, 늦게 읽혀도 걸지 않는다', async () => {
		const held = deferred<void>();
		const h = start({ styleLoaded: (link) => (link.dataset.themeStyle === 'brand' ? held.promise : Promise.resolve()) });
		h.send(deckMessage(1, { at: 0 }));
		await flush();
		expect(h.replies).toEqual([]);
		expect(themeLinks().map((link) => link.theme)).toEqual(['brand']);
		expect(h.timers()).toEqual([15_000]);
		h.fire(15_000);
		await flush();
		// 읽지 못한 테마처럼 default 로 넘어가지 않는다. 그 이동의 실패다
		expect(h.replies).toEqual([{ type: 'stop-failed', seq: 1, at: 0, message: expect.stringMatching(/테마 brand.*15초 안에 읽지 못했다/) }]);
		expect(staged(h.root)).toEqual([]);
		expect(themeLinks()).toEqual([]);
		expect(h.timers()).toEqual([]);
		held.resolve();
		await flush();
		expect(h.replies).toHaveLength(1);
		expect(staged(h.root)).toEqual([]);
		expect(themeLinks()).toEqual([]);
		expect(h.mounts).toEqual([]);
	});

	it('한도를 넘긴 테마 스타일은 읽지 못한 것으로 기억하지 않는다. 다음 이동이 다시 걸어 읽히면 그 테마로 그린다', async () => {
		let held: Promise<void> | null = new Promise<void>(() => {});
		const h = start({
			styleLoaded: (link) => {
				if (link.dataset.themeStyle !== 'brand' || held === null) return Promise.resolve();
				return held;
			}
		});
		h.send(deckMessage(1, { at: 0 }));
		await flush();
		h.fire(15_000);
		await flush();
		expect(h.replies).toHaveLength(1);
		held = null;
		h.send(key('End'));
		await flush();
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 1, at: 2 });
		expect(themeLinks().map((link) => link.theme)).toEqual(['brand']);
	});

	it('앞뒤 구간의 청크가 15초 안에 오지 않으면 그 구간을 밝힌 stop-failed 로 한 번 답하고, 늦게 온 청크로 그 구간을 올리지 않는다', async () => {
		const held = deferred<void>();
		const h = start({ chunk: (url, real) => (url.endsWith('/scenes/b.js') ? held.promise.then(() => real) : undefined) });
		h.send(deckMessage(1, { at: 0 }));
		await flush();
		expect(staged(h.root)).toEqual(['a:하나']);
		expect(h.replies).toEqual([]);
		// b 의 불러오기 한도와 준비됨의 한도
		expect(h.timers()).toEqual([15_000, 15_000]);
		h.fire(15_000);
		await flush();
		expect(h.replies).toEqual([
			{ type: 'stop-failed', seq: 1, at: 0, message: expect.stringMatching(/앞뒤 구간 1\(장면 b\).*15초 안에 불러오지 못했다/) }
		]);
		expect(staged(h.root)).toEqual(['a:하나']);
		expect(h.timers()).toEqual([]);
		held.resolve();
		await flush();
		expect(h.replies).toHaveLength(1);
		expect(staged(h.root)).toEqual(['a:하나']);
	});

	it('불러오는 사이 더 새 이동이 오거나 닫으면 불러오기의 한도 타이머를 남기지 않는다', async () => {
		const h = start({ chunk: (url, real) => (url.endsWith('/scenes/b.js') ? new Promise(() => {}) : Promise.resolve(real)) });
		h.send(deckMessage(1, { at: 0 }));
		await flush();
		expect(h.timers()).toEqual([15_000, 15_000]);
		// 같은 자리를 다시 그리는 이동은 청크의 한도를 이어받고 준비됨의 한도만 다시 건다
		h.send(key('Home'));
		await flush();
		expect(h.timers()).toEqual([15_000, 15_000]);
		h.close();
		expect(h.timers()).toEqual([]);
	});

	it('장면을 불러온 바로 그 차례에 그 이동이 그만둬지면, 그 불러오기가 건 장면 스타일을 문서에 남기지 않는다', async () => {
		const mounts: unknown[] = [];
		const real = fakeScene('a', mounts);
		let styled = false;
		let renewed = false;
		let renew = (): void => {};
		// 불러오기가 a 의 장면 스타일을 다 읽은 뒤 처음 scene.id 를 보는 그때(스타일 뒤의 마지막 확인) 더 새 deck 이 온다. 그 불러오기는
		// 그만둔 것을 보는 마지막 자리를 이미 지났다
		const a = {
			...real,
			scene: {
				version: 1,
				get id(): string {
					if (styled && !renewed) {
						renewed = true;
						renew();
					}
					return 'a';
				}
			}
		};
		const h = start({
			chunks: { [abs(`${GEN}/scenes/a.js`)]: a, [abs(`${GEN}/scenes/b.js`)]: fakeScene('b') },
			styleLoaded: (link) =>
				link.dataset.sceneStyle === 'a' && !renewed
					? Promise.resolve().then(() => {
							styled = true;
						})
					: Promise.resolve()
		});
		renew = () => h.send(deckMessage(2, { at: 0 }));
		h.send(deckMessage(1, { at: 0 }));
		await flush();
		expect(renewed).toBe(true);
		expect(h.replies).toEqual([{ type: 'stop', seq: 2, at: 0 }]);
		// 문서에 남은 a 의 스타일은 새 deck 이 올린 구간의 것 하나다
		expect(sceneLinks()).toEqual(['a']);
		expect(mounts).toHaveLength(1);
	});

	it(`테마 글꼴이 오지 않는 덱은 장면 청크가 바로 와 있으면 font-unavailable 과 stop 으로 답한다(불러오기의 한도가 그 답을 실패로 바꾸지 않는다)`, async () => {
		const h = start({ fontLoaded: () => new Promise(() => {}), fontTimeoutMs: 15_000 });
		h.send(deckMessage(1, { at: 0 }));
		await flush();
		h.fire(15_000);
		await flush();
		expect(h.replies).toEqual([
			{ type: 'font-unavailable', seq: 1, theme: 'brand', fonts: [abs(FONT.brand1), abs(FONT.brand2)] },
			{ type: 'stop', seq: 1, at: 0 }
		]);
	});
});
