import { afterEach, describe, expect, it, vi } from 'vitest';
import { LATE_MS } from './audience.client.ts';
import { deckBoot, deferred, flush, start, themeRoot, type Harness } from './deck-player-harness.client.ts';

// 발표 문서가 그리지 못한 자리. 발표자 보기에 알리는 자리(linkSource)는 청중이 보는 자리이고, 다음은 그 자리를 다시 부른다.
// 정지 자리 0·1 은 장면 a 의 구간이고 2 는 장면 b 의 구간이다.

afterEach(() => {
	document.body.replaceChildren();
});

/** 장면 b 의 청크를 받는 길을 시험이 정하는 발표 문서 */
async function presenting(at: number, load: (real: unknown) => Promise<unknown> | undefined): Promise<Harness> {
	const h = start({ boot: deckBoot('present'), chunk: (url, real) => (url.endsWith('/b.js') ? load(real) : undefined) });
	h.begin(at);
	await flush();
	return h;
}

const send = async (h: Harness, action: 'next' | 'prev' | 'goto', at?: number): Promise<void> => {
	h.linkSource.onCommand(at === undefined ? { action } : { action, at });
	await flush();
};
const shown = (h: Harness): string | null | undefined => [...themeRoot(h.root).querySelectorAll('p')].find((p) => p.closest('[inert]') === null)?.textContent;

describe('발표 문서: 불러오지 못한 자리', () => {
	it('청중 화면은 앞 그림 그대로이고, 알리는 자리와 해시도 그 자리에 남는다', async () => {
		const h = await presenting(1, () => Promise.reject(new Error('연결이 끊겼다')));
		expect(h.linkSource.state()).toMatchObject({ at: 1 });
		expect(h.linkSource.state().unseen).toBeUndefined();
		await send(h, 'next');
		expect(shown(h)).toBe('a:하나');
		expect(h.linkSource.state()).toMatchObject({ at: 1, unseen: { at: 2, failed: true, next: 2, blank: false } });
		expect(h.remembered.at(-1)).toBe(1);
	});

	it('다음을 다시 누르면 그 자리를 다시 불러 그린다. 화면의 키로 눌러도 같다', async () => {
		let online = false;
		const h = await presenting(1, () => (online ? undefined : Promise.reject(new Error('연결이 끊겼다'))));
		await send(h, 'next');
		online = true;
		document.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowRight', bubbles: true, cancelable: true }));
		await flush();
		expect(shown(h)).toBe('b:둘');
		expect(h.linkSource.state()).toMatchObject({ at: 2 });
		expect(h.linkSource.state().unseen).toBeUndefined();
		expect(h.remembered.at(-1)).toBe(2);
	});

	it('이전은 청중이 보던 자리로 돌아오고, 한 번 더 누르면 그 앞으로 간다', async () => {
		const h = await presenting(1, () => Promise.reject(new Error('연결이 끊겼다')));
		await send(h, 'next');
		await send(h, 'prev');
		expect(h.linkSource.state()).toMatchObject({ at: 1 });
		expect(h.linkSource.state().unseen).toBeUndefined();
		await send(h, 'prev');
		expect(h.linkSource.state()).toMatchObject({ at: 0 });
		expect(h.linkSource.state().unseen).toBeUndefined();
	});

	it('그림이 오래 나오지 않으면 불러오는 중이라고 알리고, 나오면 그 자리로 바뀐다', async () => {
		const chunk = deferred<void>();
		const h = await presenting(1, (real) => chunk.promise.then(() => real));
		await send(h, 'next');
		expect(h.linkSource.state()).toMatchObject({ at: 1 });
		expect(h.linkSource.state().unseen).toBeUndefined();
		h.advance(LATE_MS);
		expect(h.linkSource.state().unseen).toEqual({ at: 2, failed: false, next: null, blank: false });
		chunk.resolve();
		await flush();
		expect(h.linkSource.state()).toMatchObject({ at: 2 });
		expect(h.linkSource.state().unseen).toBeUndefined();
	});

	it('여는 자리를 그리지 못하면 화면이 비었다고 알리고, 다음은 그 자리를 다시 부른다', async () => {
		let online = false;
		const h = await presenting(2, () => (online ? undefined : Promise.reject(new Error('연결이 끊겼다'))));
		expect(h.linkSource.state()).toMatchObject({ at: 2, unseen: { at: 2, failed: true, next: 2, blank: true } });
		online = true;
		await send(h, 'next');
		expect(shown(h)).toBe('b:둘');
		expect(h.linkSource.state().unseen).toBeUndefined();
	});
});

it('지금 보이는 매체의 빈자리만 알리고 다시 읽히거나 숨으면 알림을 거둔다', async () => {
	const h = await presenting(0, () => undefined);
	const medium = document.createElement('div');
	medium.dataset.mediaUnread = '';
	const box = document.createElement('div');
	box.append(medium);
	themeRoot(h.root).append(box);
	const stage = h.root.querySelector('.ph-stage:not([inert])');
	if (!stage) throw new Error('무대가 없다');
	vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 100));
	const bounds = vi.spyOn(medium, 'getBoundingClientRect');
	bounds.mockReturnValue(new DOMRect(100, 20, 50, 50));
	expect(h.linkSource.state().mediaUnread).toBeUndefined();
	bounds.mockReturnValue(new DOMRect(99, 20, 50, 50));
	expect(h.linkSource.state().mediaUnread).toBe(true);
	expect(h.linkSource.state().unseen).toBeUndefined();
	box.hidden = true;
	expect(h.linkSource.state().mediaUnread).toBeUndefined();
	box.hidden = false;
	await send(h, 'goto', 2);
	expect(h.linkSource.state().mediaUnread).toBeUndefined();
	await send(h, 'goto', 0);
	medium.remove();
	expect(h.linkSource.state().mediaUnread).toBeUndefined();
});

it('주소가 없거나 아직 읽지 않은 그림은 오류로 세지 않는다', async () => {
	const h = await presenting(0, () => undefined);
	const stage = h.root.querySelector('.ph-stage:not([inert])');
	if (!stage) throw new Error('무대가 없다');
	const img = new Image();
	themeRoot(h.root).append(img);
	const rect = new DOMRect(0, 0, 100, 100);
	vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue(rect);
	const bounds = vi.spyOn(img, 'getBoundingClientRect').mockReturnValue(rect);
	const complete = vi.spyOn(img, 'complete', 'get').mockReturnValue(true);
	expect(h.linkSource.state().mediaUnread).toBeUndefined();
	img.loading = 'lazy';
	img.src = 'photo.jpg';
	complete.mockReturnValue(false);
	expect(h.linkSource.state().mediaUnread).toBeUndefined();
	complete.mockReturnValue(true);
	expect(h.linkSource.state().mediaUnread).toBe(true);
	// 크기를 주지 않은 그림은 읽지 못하면 자리만 남는다.
	bounds.mockReturnValue(new DOMRect(20, 20, 0, 0));
	expect(h.linkSource.state().mediaUnread).toBe(true);
	bounds.mockReturnValue(new DOMRect(100, 20, 0, 0));
	expect(h.linkSource.state().mediaUnread).toBeUndefined();
});

it('영상은 source를 모두 읽지 못했을 때도 알리고, 주소가 빈 영상은 세지 않는다', async () => {
	const h = await presenting(0, () => undefined);
	const stage = h.root.querySelector('.ph-stage:not([inert])');
	if (!stage) throw new Error('무대가 없다');
	const video = document.createElement('video');
	themeRoot(h.root).append(video);
	const rect = new DOMRect(0, 0, 100, 100);
	vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue(rect);
	vi.spyOn(video, 'getBoundingClientRect').mockReturnValue(rect);
	const network = vi.spyOn(video, 'networkState', 'get').mockReturnValue(HTMLMediaElement.NETWORK_NO_SOURCE);
	const seen = () => h.linkSource.state().mediaUnread;
	expect(seen()).toBeUndefined();
	video.append(document.createElement('source'));
	expect(seen()).toBe(true);
	network.mockReturnValue(HTMLMediaElement.NETWORK_LOADING);
	expect(seen()).toBeUndefined();
	const error = vi.fn(() => ({ code: 4 }));
	Object.defineProperty(video, 'error', { get: error });
	video.setAttribute('src', ' ');
	expect(seen()).toBeUndefined();
	video.setAttribute('src', 'clip.mp4');
	expect(seen()).toBe(true);
});
