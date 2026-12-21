import { afterEach, describe, expect, it, vi } from 'vitest';
import { segmentMedia } from './deck-plan.wire.ts';
import { flush } from './deck-player-harness.client.ts';
import { createPreloads } from './preload.client.ts';
import { Mode, SceneProps } from './scene-input.values.ts';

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
			label: { kind: 'text', label: '설명' },
			items: { kind: 'list', item: { kind: 'list', item: { kind: 'media', label: '그림', pixels: false } } }
		}, props)).toEqual([one]);
	});

	it('서로 다른 참조도 같은 파생본을 고르면 같이 기다리며 마지막 사용자가 떠날 때 놓는다', async () => {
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
			const loads = [preload(target, [one], Mode.capture(), first.signal), preload(target, [two], Mode.capture(), second.signal)];
			await Promise.resolve();
			expect(images).toHaveLength(1);
			first.abort();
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

	it('장면이 올린 요소의 주소는 다시 받지 않고, 읽지 못한 별도 매체는 캡처에서만 거절한다', async () => {
		const head = vi.fn(async () => new Response(null, { status: 404 }));
		vi.stubGlobal('fetch', head);
		const target = document.createElement('div');
		const image = document.createElement('img');
		image.src = '/media/one';
		target.append(image);
		const preload = createPreloads(document, (ref) => ref === one ? '/media/one' : '/media/two');
		const cancel = new AbortController();
		await preload(target, [one], Mode.capture(), cancel.signal);
		expect(head).not.toHaveBeenCalled();
		await preload(target, [two], Mode.present(), cancel.signal);
		await expect(preload(target, [two], Mode.capture(), cancel.signal)).rejects.toThrow('매체를 읽지 못했다');
		expect(head).toHaveBeenCalledTimes(1);
		cancel.abort();
	});
});
