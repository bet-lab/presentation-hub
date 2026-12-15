import { describe, expect, it } from 'vitest';
import {
	BOTH_THEMES,
	FONT,
	GEN,
	abs,
	deckMessage,
	deferred,
	fakeMotions,
	fakeScene,
	flush,
	key,
	loadMessage,
	start,
	themeLinks,
	themeRoot,
	type Input
} from './deck-player-harness.client.ts';

// 준비됨(settle) 뒤의 답, 지금 자리의 테마 바꾸기, 덱의 경합과 닫기. 가짜와 띄우기는 deck-player-harness.client.ts 에 있다.

describe('준비됨(settle) 뒤의 답', () => {
	it('답이 settle 뒤에 간다(프레임 둘·글꼴 준비 앞에서는 답이 없다). 움직임은 프레임 앞에서 맞춘다', async () => {
		const fonts = deferred<void>();
		let replies = (): number => 0;
		const fake = fakeMotions(() => replies());
		const h = start({ heldFrames: true, fontsReady: () => fonts.promise, motions: fake.motions });
		replies = () => h.replies.length;
		h.send(deckMessage(1, { at: 1 }));
		await flush();
		// 장면은 올렸고 움직임도 맞췄지만(지금 구간 a 와 다음 구간 b), 문서의 글꼴이 아직이라 답하지 않는다. 프레임도 아직 세지 않는다
		expect(themeRoot(h.root).textContent).toBe('a:하나');
		expect(fake.log).toHaveLength(6);
		expect(h.replies).toEqual([]);
		expect(h.frames()).toBe(0);
		expect(h.timers()).toEqual([15_000]);

		fonts.resolve();
		await flush();
		expect(h.replies).toEqual([]);
		expect(h.frames()).toBe(1);
		h.frame();
		await flush();
		expect(h.replies).toEqual([]);
		h.frame();
		await flush();
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 1 }]);
		expect(h.timers()).toEqual([]);

		// 같은 구간 안의 update 도 같은 차례다
		h.send(key('ArrowLeft'));
		await flush();
		expect(h.updates).toHaveLength(1);
		expect(h.replies).toHaveLength(1);
		h.frame();
		await flush();
		h.frame();
		await flush();
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 1, at: 0 });
	});

	it('한도 안에 준비되지 않으면 그린 화면을 둔 채 stop-failed 로 답한다', async () => {
		const h = start({ fontsReady: () => new Promise<void>(() => {}) });
		h.send(deckMessage(1, { at: 1 }));
		await flush();
		expect(h.replies).toEqual([]);
		expect(h.timers()).toEqual([15_000]);
		h.elapse();
		await flush();
		expect(h.replies).toEqual([
			{ type: 'stop-failed', seq: 1, at: 1, message: '15초 안에 준비되지 않았다(장면의 준비 약속, 문서의 글꼴, 프레임 둘)' }
		]);
		// 시간 넘김에서는 장면을 거두지 않는다
		expect(themeRoot(h.root).textContent).toBe('a:하나');
		// 덱은 남아 다음 key 를 받는다
		h.send(key('End'));
		await flush();
		h.elapse();
		await flush();
		expect(h.replies.at(-1)).toEqual(expect.objectContaining({ type: 'stop-failed', seq: 1, at: 2 }));
		expect(themeRoot(h.root).textContent).toBe('b:둘');
	});

	it('장면의 준비 약속이 거절되면 그 까닭으로 stop-failed 를 답하고 장면을 거둔다', async () => {
		const h = start({
			chunks: {
				[abs(`${GEN}/scenes/a.js`)]: {
					...fakeScene('a'),
					mount: (target: HTMLElement, input: Input) => ({
						...fakeScene('a').mount(target, input),
						ready: Promise.reject(new Error('장면이 준비되지 못했다'))
					})
				},
				[abs(`${GEN}/scenes/b.js`)]: fakeScene('b')
			}
		});
		h.send(deckMessage(1, { at: 1 }));
		await flush();
		expect(h.replies).toEqual([{ type: 'stop-failed', seq: 1, at: 1, message: '장면이 준비되지 못했다' }]);
		// 지금 구간 a 를 거두고, 숨겨 띄운 다음 구간 b 만 남는다
		expect([...h.root.children].map((stage) => [stage.textContent, stage.hasAttribute('inert')])).toEqual([['b:둘', true]]);
		expect(h.timers()).toEqual([]);
	});

	it('답이 오기 전에 key 가 쌓이면 뒤 이동이 앞 settle 을 취소하고 마지막 이동만 답한다', async () => {
		const h = start({ heldFrames: true });
		h.send(deckMessage(1, { at: 0 }));
		await flush();
		// 첫 자리의 settle 이 프레임을 기다린다. 허브는 답을 기다리지 않고 key 를 보낸다
		expect(h.frames()).toBe(1);
		h.send(key('ArrowRight'));
		await flush();
		h.send(key('ArrowRight'));
		await flush();
		h.send(key('ArrowLeft'));
		await flush();
		// 앞 이동들의 프레임은 거두고 마지막 이동의 것만 남는다. 한도 타이머도 하나다
		expect(h.frames()).toBe(1);
		expect(h.timers()).toEqual([15_000]);
		expect(h.replies).toEqual([]);
		h.frame();
		await flush();
		h.frame();
		await flush();
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 1 }]);
		expect(themeRoot(h.root).textContent).toBe('a:하나');
		expect(h.timers()).toEqual([]);
	});

	it('더 새 deck 이 오면 앞 deck 의 settle 은 답하지 않는다', async () => {
		const h = start({ heldFrames: true });
		h.send(deckMessage(1, { at: 1 }));
		await flush();
		h.send(deckMessage(2, { at: 2 }));
		await flush();
		h.frame();
		await flush();
		h.frame();
		await flush();
		expect(h.replies).toEqual([{ type: 'stop', seq: 2, at: 2 }]);
	});
});

describe('theme: 지금 자리의 테마 바꾸기', () => {
	it('지금 자리를 고른 테마로 다시 그리고 stop 을 답한다. 고른 테마는 다음 key 에도 남는다', async () => {
		const h = start();
		h.send(deckMessage(5, { at: 1 }));
		await flush();
		h.send({ type: 'theme', theme: 'default' });
		await flush();
		expect(h.replies.slice(1)).toEqual([{ type: 'stop', seq: 5, at: 1 }]);
		expect(themeRoot(h.root).dataset.theme).toBe('default');
		expect(themeRoot(h.root).textContent).toBe('a:하나');
		expect(h.expandCalls).toHaveLength(1);

		h.send(key('ArrowRight'));
		await flush();
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 5, at: 2 });
		expect(themeRoot(h.root).dataset.theme).toBe('default');
		// 두 테마 스타일이 다 남아 있고 같은 주소는 한 번만 걸렸다
		expect(themeLinks().map((l) => l.theme)).toEqual(['brand', 'default']);
	});

	it('세대에 없는 테마를 고르면 theme-unavailable 뒤에 default 로 그린 stop 이 온다. 글꼴 알림도 같은 규칙이다', async () => {
		const h = start({ fontLoaded: (url) => (url.endsWith('/d1.woff2') ? Promise.reject(new Error('404')) : Promise.resolve()) });
		h.send(deckMessage(2, { at: 0 }));
		await flush();
		h.send({ type: 'theme', theme: 'missing' });
		await flush();
		expect(h.replies).toEqual([
			{ type: 'stop', seq: 2, at: 0 },
			{ type: 'theme-unavailable', seq: 2, theme: 'missing' },
			{ type: 'font-unavailable', seq: 2, theme: 'default', fonts: [abs(FONT.default1)] },
			{ type: 'stop', seq: 2, at: 0 }
		]);
		expect(themeRoot(h.root).dataset.theme).toBe('default');
	});

	it('새 deck 은 그 덱의 테마와 at 에서 다시 시작한다', async () => {
		const h = start();
		h.send(deckMessage(1, { at: 0 }));
		await flush();
		h.send({ type: 'theme', theme: 'default' });
		h.send(key('End'));
		await flush();
		h.send(deckMessage(2, { at: 1 }));
		await flush();
		expect(h.replies.slice(1)).toEqual([
			{ type: 'stop', seq: 1, at: 2 },
			{ type: 'stop', seq: 2, at: 1 }
		]);
		expect(themeRoot(h.root).dataset.theme).toBe('brand');
		h.send(key('ArrowRight'));
		await flush();
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 2, at: 2 });
	});
});

describe('deck 의 경합과 닫기', () => {
	it('다른 구간을 그리는 일이 스타일을 기다리는 사이 그만둔 일의 준비 약속이 늦게 거절되어도 그리던 화면을 거두지 않고 답하지 않는다', async () => {
		const aReady = deferred<void>();
		const bStyle = deferred<void>();
		let holdB = false;
		let aMounts = 0;
		const h = start({
			chunks: {
				[abs(`${GEN}/scenes/a.js`)]: {
					...fakeScene('a'),
					// 처음 올린 a 만 준비 약속을 쥔다
					mount: (target: HTMLElement, input: Input) => {
						aMounts += 1;
						return { ...fakeScene('a').mount(target, input), ready: aMounts === 1 ? aReady.promise : undefined };
					}
				},
				[abs(`${GEN}/scenes/b.js`)]: fakeScene('b')
			},
			styleLoaded: (link) => (holdB && link.href.endsWith('/assets/b.css') ? bStyle.promise : Promise.resolve())
		});
		const scenes = {
			a: { js: `${GEN}/scenes/a.js`, css: [] },
			b: { js: `${GEN}/scenes/b.js`, css: [`${GEN}/assets/b.css`] }
		};
		h.send(deckMessage(1, { at: 1, scenes }));
		await flush();
		// a 의 준비 약속을 기다리느라 아직 답이 없다
		expect(h.replies).toEqual([]);
		holdB = true;
		h.send(deckMessage(2, { at: 2, scenes }));
		await flush();
		aReady.reject(new Error('앞 장면이 늦게 거절했다'));
		await flush();
		// 새 deck 이 b 의 스타일을 기다리는 동안 화면은 비지 않고, 그만둔 deck 은 답하지 않는다
		expect(h.replies).toEqual([]);
		expect(themeRoot(h.root).textContent).toBe('a:하나');
		bStyle.resolve();
		await flush();
		expect(h.replies).toEqual([{ type: 'stop', seq: 2, at: 2 }]);
		expect(themeRoot(h.root).textContent).toBe('b:둘');
	});

	it('테마 스타일을 기다리는 사이 더 새 deck 이 오면 앞 deck 은 답하지 않는다', async () => {
		const held = deferred<void>();
		const h = start({ styleLoaded: (link) => (link.href.includes('/brand/') ? held.promise : Promise.resolve()) });
		h.send(deckMessage(1));
		await flush();
		h.send(deckMessage(2, { themes: { default: BOTH_THEMES.default ?? { css: '', fonts: [] } } }));
		await flush();
		held.resolve();
		await flush();
		expect(h.replies).toEqual([
			{ type: 'theme-unavailable', seq: 2, theme: 'brand' },
			{ type: 'stop', seq: 2, at: 1 }
		]);
		expect(themeRoot(h.root).dataset.theme).toBe('default');
		// 그만둔 앞 deck 만 기다리던 테마 스타일은 읽힌 뒤 걸지 않고 뗀다
		expect(themeLinks().map((l) => l.theme)).toEqual(['default']);
		// 새 deck 의 두 구간만 올렸다
		expect(h.mounts).toHaveLength(2);
	});

	it('글꼴을 기다리는 사이 더 새 load 가 오면 deck 은 답하지 않고 한도 타이머를 남기지 않는다', async () => {
		const font = deferred<void>();
		const h = start({
			fontLoaded: () => font.promise,
			chunks: {
				[abs(`${GEN}/scenes/a.js`)]: fakeScene('a'),
				[abs(`${GEN}/scenes/c.js`)]: fakeScene('c')
			}
		});
		h.send(deckMessage(1));
		await flush();
		expect(h.timers()).toEqual([15_000]);
		h.send(loadMessage(2, 'c'));
		await flush();
		expect(h.timers()).toEqual([]);
		font.resolve();
		await flush();
		expect(h.replies).toEqual([{ type: 'mounted', seq: 2, scene: 'c' }]);
		expect(themeRoot(h.root).hasAttribute('data-theme')).toBe(false);
		expect(themeRoot(h.root).textContent).toBe('c:제목');
	});

	it('load 를 기다리는 사이 더 새 deck 이 오면 load 는 답하지 않고, 지나간 seq 의 deck 은 받지 않는다', async () => {
		const slow = deferred<unknown>();
		const h = start({
			chunks: {
				[abs(`${GEN}/scenes/a.js`)]: fakeScene('a'),
				[abs(`${GEN}/scenes/b.js`)]: fakeScene('b'),
				[abs(`${GEN}/scenes/c.js`)]: slow.promise
			}
		});
		h.send(loadMessage(1, 'c'));
		h.send(deckMessage(2));
		await flush();
		slow.resolve(fakeScene('c'));
		await flush();
		h.send(deckMessage(2));
		h.send(deckMessage(1));
		await flush();
		expect(h.replies).toEqual([{ type: 'stop', seq: 2, at: 1 }]);
		expect(themeRoot(h.root).textContent).toBe('a:하나');
	});

	it('close() 뒤에는 테마·글꼴·장면이 늦게 와도 답하지 않고 타이머를 남기지 않는다', async () => {
		const style = deferred<void>();
		const first = start({ styleLoaded: () => style.promise });
		first.send(deckMessage(1));
		await flush();
		first.close();
		style.resolve();
		await flush();
		expect(first.replies).toEqual([]);
		expect(first.mounts).toEqual([]);

		const font = deferred<void>();
		const second = start({ fontLoaded: () => font.promise });
		second.send(deckMessage(1));
		await flush();
		expect(second.timers()).toEqual([15_000]);
		second.close();
		expect(second.timers()).toEqual([]);
		font.resolve();
		await flush();
		expect(second.replies).toEqual([]);
		expect(second.mounts).toEqual([]);
		expect(second.root.children).toHaveLength(0);

		// 닫은 뒤에 온 메시지에는 답하지 않는다
		const third = start();
		third.close();
		third.send(deckMessage(1));
		await flush();
		expect(third.replies).toEqual([]);
	});
});
