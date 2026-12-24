import { afterEach, describe, expect, it, vi } from 'vitest';
import { beat, defineScene, followClip, list, media, sceneMeta, text, variant } from '@presentation-hub/scene-kit/core';
import { segmentMedia } from './deck-plan.wire.ts';
import { abs, deckMessage, fakeScene, flush, GEN, PLAN, start } from './deck-player-harness.client.ts';
import { createPreloads } from './preload.client.ts';
import { Mode, Phase, SceneProps } from './scene-input.values.ts';
import { collectVideos, videoBindings } from './video-source.client.ts';

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

const one = 'media:' + '1'.repeat(64);
const two = 'media:' + '2'.repeat(64);

describe('구간의 조건부 매체 준비', () => {
	it('중첩 목록에서도 매체 칸만 모으고 참조가 같은 값은 하나만 둔다', () => {
		const props = SceneProps.parse({ label: two, items: [[one], [one, '다른 글']] });
		if (!(props instanceof SceneProps)) throw new Error('시험 입력이 틀렸다');
		expect(segmentMedia({
			label: { kind: 'text', label: '설명', description: null },
			items: { kind: 'list', description: null, item: { kind: 'list', description: null, item: { kind: 'media', label: '그림', description: null, pixels: false } } }
		}, props)).toEqual([one]);
	});

	it('다음 구간의 판을 옮겨 그린 갈래만 준비하고 예전 주소와 매체처럼 생긴 글은 건너뛴다', async () => {
		const requests: unknown[] = [];
		vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
			requests.push([init.method, url]);
			return new Response(null, { status: 404 });
		});
		const retired = 'media:' + '3'.repeat(64);
		const scene = defineScene({
			id: 'b', name: '목록', kind: 'slide', version: 2,
			props: {
				title: text({ label: '제목' }),
				rows: list(variant({ label: '줄', tag: 'role', cases: {
					group: { items: list(variant({ label: '칸', tag: 'kind', cases: {
						label: { src: text({ label: '글' }) },
						clip: { src: media({ label: '영상' }), show: beat({ label: '등장' }) }
					} })) }
				} }))
			},
			migrate: () => ({ title: '둘', rows: [{ role: 'group', items: [
				{ kind: 'label', src: one }, { kind: 'clip', src: two, show: 1 }, { kind: 'clip', src: two, show: 0 }
			] }] })
		});
		const plan = structuredClone(PLAN);
		const next = plan.segments[1];
		const arrival = plan.stops[2];
		if (!next || !arrival) throw new Error('뒤 구간이 필요하다');
		next.props = { title: '둘', rows: [{ role: 'group', items: [{ kind: 'clip', src: retired, show: 0 }] }] };
		next.range = [0.3, 1];
		arrival.progress = 0.3;
		plan.stops.push({ ...arrival, progress: 0.83, at: 3, dur: 750 });
		const original = structuredClone(plan);
		const mounts: unknown[] = [];
		const h = start({ expandDeck: () => plan, chunks: {
			[abs(`${GEN}/scenes/a.js`)]: fakeScene('a'),
			[abs(`${GEN}/scenes/b.js`)]: { ...fakeScene('b', mounts), scene }
		} });
		h.send({ ...deckMessage(1), sceneMetas: { scenes: [sceneMeta(scene)] } });
		await flush();
		expect(mounts).toMatchObject([{ input: { phase: 'idle', props: { rows: [{ items: [
			{ src: one }, { src: two, show: 0.83 }, { src: two, show: 0.3 }
		] }] } } }]);
		expect(requests).toEqual([['HEAD', two]]);
		expect(plan).toEqual(original);
	});

	it.each([false, true])('서로 다른 참조의 공유 해독은 첫 장면이 내려가도 남는다 (장면 그림 %s)', async (drawn) => {
		const decoded = Promise.withResolvers<void>();
		const images: HTMLImageElement[] = [];
		const prior = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'decode');
		Object.defineProperty(HTMLImageElement.prototype, 'decode', { configurable: true, value() {
			images.push(this);
			return decoded.promise;
		} });
		try {
			const url = 'media/' + 'a'.repeat(64) + '.png';
			const preload = createPreloads(document, () => url);
			const first = new AbortController();
			const second = new AbortController();
			const target = document.createElement('div');
			const picture = document.createElement('img');
			picture.src = url;
			if (drawn) target.append(picture);
			let ready = false;
			const loads = [
				preload(target, [one], Mode.capture(), first.signal),
				preload(document.createElement('div'), [two], Mode.capture(), second.signal).then(() => { ready = true; })
			];
			await Promise.resolve();
			expect(images).toHaveLength(1);
			expect(images[0]).not.toBe(picture);
			picture.removeAttribute('src');
			picture.remove();
			first.abort();
			await flush();
			expect(ready).toBe(false);
			expect(images[0]?.getAttribute('src')).toBe(url);
			decoded.resolve();
			await Promise.all(loads);
			second.abort();
			expect(images[0]?.hasAttribute('src')).toBe(false);
		} finally {
			if (prior) Object.defineProperty(HTMLImageElement.prototype, 'decode', prior);
			else Reflect.deleteProperty(HTMLImageElement.prototype, 'decode');
		}
	});

	it('마지막 사용자가 떠나면 기다리던 형식 요청을 취소하고 같은 주소를 다시 준비할 수 있다', async () => {
		const requests: AbortSignal[] = [];
		vi.stubGlobal('fetch', (_url: string, { signal }: { signal: AbortSignal }) => {
			requests.push(signal);
			return new Promise<Response>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
		});
		const preload = createPreloads(document, () => '/media/one');
		const target = document.createElement('div');
		for (let attempt = 0; attempt < 2; attempt++) {
			const user = new AbortController();
			const pending = preload(target, [one], Mode.present(), user.signal);
			expect(requests[attempt]?.aborted).toBe(false);
			user.abort();
			expect(requests[attempt]?.aborted).toBe(true);
			await pending;
		}
		expect(requests).toHaveLength(2);
	});

	it('장면의 실제 영상과 조건부 준비는 같은 첫 프레임과 오류를 기다린다', async () => {
		const url = '/media/one';
		const target = document.createElement('div');
		const clip = document.createElement('video');
		clip.src = url;
		clip.preload = 'auto';
		target.append(clip);
		const other = document.createElement('div');
		const elements = vi.spyOn(document, 'createElement');
		const head = vi.fn();
		vi.stubGlobal('fetch', head);
		for (const event of ['loadeddata', 'error']) {
			const preload = createPreloads(document, () => url);
			const first = new AbortController();
			const second = new AbortController();
			const present = preload(target, [one], Mode.present(), first.signal);
			let pending = true;
			const capture = preload(other, [two], Mode.capture(), second.signal).finally(() => { pending = false; });
			await flush();
			expect(pending).toBe(true);
			clip.dispatchEvent(new Event(event));
			if (event === 'error') await expect(capture).rejects.toThrow('매체를 읽지 못했다');
			else await capture;
			await present;
			first.abort();
			second.abort();
		}
		expect(head).not.toHaveBeenCalled();
		expect(elements).not.toHaveBeenCalledWith('video');
	});

	it('장면이 만든 분리 영상만 모으고 동기 그리기가 끝나면 문서의 원래 생성기를 복구한다', async () => {
		const before = Object.getOwnPropertyDescriptor(document, 'createElement');
		const original = document.createElement;
		const found: HTMLVideoElement[] = [];
		const pending = Promise.withResolvers<void>();
		const draw = collectVideos(document, () => {
			document.createElement('canvas');
			document.createElement('video');
			return pending.promise;
		}, (video) => found.push(video));
		expect(document.createElement).toBe(original);
		expect(Object.getOwnPropertyDescriptor(document, 'createElement')).toEqual(before);
		expect(found).toHaveLength(1);
		pending.resolve();
		await draw;
		const existing = vi.spyOn(document, 'createElement');
		expect(() => collectVideos(document, () => {
			document.createElement('div');
			throw new Error('그리기 실패');
		}, () => {})).toThrow('그리기 실패');
		expect(existing).toHaveBeenCalledWith('div');
		expect(document.createElement).toBe(existing);
	});

	it('분리 영상은 숨긴 동안 늦게 재생해도 멈추고, 구간이 떠나면 재생을 더 감시하지 않는다', async () => {
		const target = document.createElement('div');
		const preload = createPreloads(document, () => '/media/one');
		const clip = preload.draw(target, Phase.active(), () => document.createElement('video'), true);
		let paused = false;
		Object.defineProperty(clip, 'paused', { get: () => paused });
		const pause = vi.spyOn(clip, 'pause').mockImplementation(() => { paused = true; });
		clip.src = '/media/one';
		clip.preload = 'auto';
		const owner = new AbortController();
		const ready = preload(target, [one], Mode.capture(), owner.signal);
		clip.dispatchEvent(new Event('loadeddata'));
		await ready;
		expect(pause).not.toHaveBeenCalled();
		preload.draw(target, Phase.idle(), () => {});
		expect(pause).toHaveBeenCalledOnce();
		paused = false;
		clip.dispatchEvent(new Event('play'));
		expect(pause).toHaveBeenCalledTimes(2);
		preload.draw(target, Phase.active(), () => {});
		paused = false;
		clip.dispatchEvent(new Event('play'));
		expect(pause).toHaveBeenCalledTimes(2);
		owner.abort();
		expect(pause).toHaveBeenCalledTimes(3);
		paused = false;
		clip.dispatchEvent(new Event('play'));
		expect(pause).toHaveBeenCalledTimes(3);
	});

	it('첫 후보를 기다리는 동안 장면이 다른 주소를 넣으면 옛 후보로 덮지 않는다', () => {
		const clip = document.createElement('video');
		clip.src = '/media/one';
		Object.defineProperties(clip, {
			paused: { value: false },
			networkState: { value: HTMLMediaElement.NETWORK_NO_SOURCE }
		});
		const owner = new AbortController();
		const videos = videoBindings(document, '/media/one', owner.signal);
		videos.refresh([clip], true);
		expect(clip.hasAttribute('src')).toBe(false);
		expect(videos.drawn()).toBe(true);
		clip.src = '/media/two';
		videos.select('blob:one', [clip]);
		expect(clip.getAttribute('src')).toBe('/media/two');
		expect(clip.querySelector('source')).toBeNull();
		owner.abort();
	});

	it.each(['play', 'seeking', 'loadstart'])('%s 요청을 받은 요소의 주소를 지키고 별도 전송 대신 실제 프레임을 기다린다', async (event) => {
		const started = Promise.withResolvers<AbortSignal>();
		vi.stubGlobal('fetch', async (_: string, options: RequestInit) => {
			if (options.method === 'HEAD') return new Response(null, {
				headers: { 'content-type': 'video/mp4', 'content-length': '512' }
			});
			const signal = options.signal;
			if (!signal) throw new Error('중단 신호가 없다');
			started.resolve(signal);
			return new Promise<Response>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
		});
		const target = document.createElement('div');
		const clip = document.createElement('video');
		clip.preload = 'auto';
		clip.src = '/media/one';
		clip.playbackRate = 0.75;
		clip.muted = true;
		target.append(clip);
		const preload = createPreloads(document, () => '/media/one');
		const owner = new AbortController();
		let ready = false;
		const pending = preload(target, [one], Mode.capture(), owner.signal, () => true).then(() => { ready = true; });
		const request = await started.promise;
		Object.defineProperty(clip, 'networkState', { value: HTMLMediaElement.NETWORK_LOADING });
		clip.dispatchEvent(new Event('loadstart'));
		expect(request.aborted).toBe(false);
		if (event === 'loadstart') clip.dispatchEvent(new Event('emptied'));
		else Object.defineProperty(clip, event === 'play' ? 'paused' : 'seeking', { value: event !== 'play' });
		clip.dispatchEvent(new Event(event));
		await flush();
		expect(request.aborted).toBe(true);
		expect(ready).toBe(false);
		expect(clip.getAttribute('src')).toBe('/media/one');
		expect(clip.preload).toBe('auto');
		expect(clip.playbackRate).toBe(0.75);
		expect(clip.muted).toBe(true);
		clip.dispatchEvent(new Event('loadeddata'));
		await pending;
		owner.abort();
	});

	it('공유하는 두 구간의 대기는 각각 취소하고 마지막 구간에서 한 번만 범위 요청을 멈춘다', async () => {
		const transfers: AbortSignal[] = [];
		vi.stubGlobal('fetch', async (_: string, options: RequestInit) => {
			if (options.method === 'HEAD') return new Response(null, {
				headers: { 'content-type': 'video/mp4', 'content-length': '1024' }
			});
			const signal = options.signal;
			if (!signal) throw new Error('중단 신호가 없다');
			transfers.push(signal);
			return new Promise<Response>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
		});
		const preload = createPreloads(document, () => '/media/one');
		const first = new AbortController();
		const second = new AbortController();
		const oneReady = preload(document.createElement('div'), [one], Mode.capture(), first.signal);
		const twoReady = preload(document.createElement('div'), [two], Mode.capture(), second.signal);
		await flush();
		expect(transfers).toHaveLength(1);
		first.abort();
		await oneReady;
		expect(transfers[0]?.aborted).toBe(false);
		second.abort();
		await twoReady;
		expect(transfers[0]?.aborted).toBe(true);
	});

	it('요청과 다른 범위가 오면 영상을 만들지 않고 캡처에 원인을 보낸다', async () => {
		vi.stubGlobal('fetch', async (_: string, options: RequestInit) => {
			const headers = { 'content-type': 'video/mp4', 'content-length': '4' };
			return options.method === 'HEAD' ? new Response(null, { headers }) :
				new Response('1234', { status: 206, headers: { ...headers, 'content-range': 'bytes 1-4/5' } });
		});
		const preload = createPreloads(document, () => '/media/one');
		const first = new AbortController();
		const loading = preload(document.createElement('div'), [one], Mode.capture(), first.signal);
		await expect(loading).rejects.toMatchObject({ cause: new Error('영상 범위를 읽지 못했다 (206)') });
		first.abort();
	});

	it('발표에서 한 매체가 실패해도 다른 매체의 준비까지 기다린다', async () => {
		const delayed = Promise.withResolvers<Response>();
		vi.stubGlobal('fetch', async (url: string) => url === '/media/one' ? new Response(null, { status: 404 }) : delayed.promise);
		const preload = createPreloads(document, (ref) => ref === one ? '/media/one' : '/media/two');
		const user = new AbortController();
		let ready = false;
		const pending = preload(document.createElement('div'), [one, two], Mode.present(), user.signal).then(() => { ready = true; });
		await flush();
		expect(ready).toBe(false);
		delayed.resolve(new Response(null, { status: 404 }));
		await pending;
		expect(ready).toBe(true);
		user.abort();
	});

	it('한 구간의 대기 영상도 처음부터 같은 본문을 쓰고 각자 첫 프레임의 실패를 알린다', async () => {
		const url = '/media/one';
		const shared = 'blob:shared';
		const release = vi.fn();
		// 주소 비교는 원래 생성자에 맡기고 jsdom에 없는 Blob 메서드만 시험용 생성자에 붙인다.
		vi.stubGlobal('URL', Object.assign(URL.bind(null), { createObjectURL: () => shared, revokeObjectURL: release }));
		vi.stubGlobal('fetch', async (_: string, options: RequestInit) => new Response(
			options.method === 'HEAD' ? null : '1234', { headers: { 'content-type': 'video/mp4', 'content-length': '4' } }
		));
		vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
		vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
		const target = document.createElement('div');
		const current = document.createElement('video');
		const next = document.createElement('video');
		Object.defineProperty(current, 'error', { value: null });
		current.preload = next.preload = 'auto';
		target.append(current, next);
		const first = followClip(current, url);
		const queued = followClip(next, url);
		const user = new AbortController();
		const preload = createPreloads(document, () => url);
		try {
			const ready = preload(target, [one], Mode.capture(), user.signal);
			await flush();
			expect(current.src).toBe(shared);
			expect(next.hasAttribute('src')).toBe(false);
			current.dispatchEvent(new Event('loadeddata'));
			await first.read;
			expect(next.src).toBe(shared);
			await ready;
			expect(release).not.toHaveBeenCalled();
			Object.defineProperty(next, 'error', { value: { code: 2 } });
			next.dispatchEvent(new Event('error'));
			await expect(queued.read).rejects.toThrow('영상을 읽지 못했다');
		} finally {
			user.abort();
			queued.stop();
			first.stop();
		}
		expect(release).toHaveBeenCalledExactlyOnceWith(shared);
	});

	it('앞 구간의 첫 프레임을 기다리는 영상은 장면이 읽고 나머지 주소만 미리 받는다', async () => {
		const head = vi.fn(async () => new Response(null, { status: 404 }));
		vi.stubGlobal('fetch', head);
		vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
		vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
		const current = document.createElement('video');
		const next = document.createElement('video');
		Object.defineProperty(current, 'error', { value: null });
		current.preload = next.preload = 'auto';
		const target = document.createElement('div');
		target.append(next);
		const first = followClip(current, '/media/one');
		const queued = followClip(next, '/media/one');
		const preload = createPreloads(document, (ref) => ref === one ? '/media/one' : '/media/two');
		const cancel = new AbortController();
		try {
			expect(next.hasAttribute('src')).toBe(false);
			await preload(target, [one], Mode.capture(), cancel.signal);
			expect(head).not.toHaveBeenCalled();
			await expect(preload(target, [one, two], Mode.capture(), cancel.signal)).rejects.toThrow('매체를 읽지 못했다');
			expect(head).toHaveBeenCalledExactlyOnceWith('/media/two', expect.anything());
			current.dispatchEvent(new Event('loadeddata'));
			await first.read;
			expect(next.getAttribute('src')).toBe('/media/one');
			Object.defineProperty(next, 'error', { value: { code: 2 } });
			next.dispatchEvent(new Event('error'));
			await expect(queued.read).rejects.toThrow('영상을 읽지 못했다');
		} finally {
			cancel.abort();
			queued.stop();
			first.stop();
		}
	});

	it('공유 그림의 해독 실패 주소는 취소되지 않은 캡처에서만 알린다', async () => {
		const target = document.createElement('div');
		const image = document.createElement('img');
		image.src = '/media/one';
		target.append(image);
		const dispatch = vi.spyOn(document, 'dispatchEvent');
		for (const scenario of ['발표', '취소', '캡처']) {
			dispatch.mockClear();
			const owner = new AbortController();
			const probe = document.createElement('img');
			const failure = new Error('해독 실패');
			probe.decode = async () => { throw failure; };
			vi.spyOn(document, 'createElement').mockReturnValueOnce(probe);
			const preload = createPreloads(document, () => '/media/one');
			const pending = preload(target, [one], scenario === '발표' ? Mode.present() : Mode.capture(), owner.signal);
			if (scenario === '취소') owner.abort();
			if (scenario === '캡처') await expect(pending).rejects.toMatchObject({ cause: failure });
			else await pending;
			owner.abort();
			const reports = dispatch.mock.calls.map(([event]) => event).filter((event) => event.type === 'ph:image-decode-failed');
			expect(reports).toEqual(scenario === '캡처' ? [expect.objectContaining({ detail: image.src })] : []);
		}
	});

	it('장면이 올린 요소의 주소는 다시 받지 않고, 읽지 못한 별도 매체는 캡처에서만 거절한다', async () => {
		const head = vi.fn(async () => new Response(null, { status: 404 }));
		vi.stubGlobal('fetch', head);
		const target = document.createElement('div');
		const image = document.createElement('img');
		image.src = '/media/one';
		target.append(image);
		const probe = document.createElement('img');
		probe.decode = vi.fn(async () => {});
		vi.spyOn(document, 'createElement').mockReturnValueOnce(probe);
		const preload = createPreloads(document, (ref) => ref === one ? '/media/one' : '/media/two');
		const cancel = new AbortController();
		await preload(target, [one], Mode.capture(), cancel.signal);
		expect(probe.decode).toHaveBeenCalledOnce();
		expect(head).not.toHaveBeenCalled();
		await preload(target, [two], Mode.present(), cancel.signal);
		await expect(preload(target, [two], Mode.capture(), cancel.signal)).rejects.toThrow('매체를 읽지 못했다');
		expect(head).toHaveBeenCalledTimes(1);
		cancel.abort();
	});
});
