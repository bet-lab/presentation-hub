import { afterEach, describe, expect, it, vi } from 'vitest';
import { DerivedMedia, DerivedOriginal } from './boot.model.ts';
import { MediaHash } from './canvas.values.ts';
import { bakedMediaResolver, derivedMediaResolver, hubMediaResolver, sceneMedia, unsavedMediaResolver } from './media.client.ts';
import { UnsavedFile } from './preview.model.ts';
import { readSource } from './video-source.client.ts';

// 장면이 넘긴 media:<sha256> 를 주소로 바꾸는 해석기. 허브의 플레이어는 서버가 고른 파생본 표를 먼저 본다.

const hexOf = (letter: string): string => letter.repeat(64);

const hashOf = (hex: string): MediaHash => {
	const hash = MediaHash.parse(hex);
	if (!(hash instanceof MediaHash)) throw new Error(`해시가 아니다: ${hex}`);
	return hash;
};

describe('derivedMediaResolver', () => {
	const [video, play, poster, silent, image] = [hexOf('a'), hexOf('b'), hexOf('c'), hexOf('d'), hexOf('e')];
	const table = new DerivedMedia([
		new DerivedOriginal(hashOf(video), hashOf(play), hashOf(poster)),
		new DerivedOriginal(hashOf(silent), null, hashOf(poster))
	]);
	const resolve = derivedMediaResolver(table, hubMediaResolver());

	it('재생용 파생본이 있는 영상 원본에는 그 파생본의 주소를 준다', () => {
		expect(resolve(`media:${video}`)).toBe(`/media/${play}`);
	});

	it('재생용이 없는 원본과 표에 없는 매체에는 원본의 주소를 준다', () => {
		expect(resolve(`media:${silent}`)).toBe(`/media/${silent}`);
		expect(resolve(`media:${image}`)).toBe(`/media/${image}`);
		// 파생본을 원본처럼 가리켜도 그 주소 그대로다(파생본의 파생본을 찾지 않는다)
		expect(resolve(`media:${play}`)).toBe(`/media/${play}`);
	});

	it('빈 표는 안쪽 해석기와 같다', () => {
		const plain = derivedMediaResolver(DerivedMedia.none(), hubMediaResolver());
		expect(plain(`media:${video}`)).toBe(`/media/${video}`);
	});

	it('매체 참조 꼴이 아닌 글은 안쪽 해석기가 거절한다', () => {
		for (const ref of [video, `media:${video.slice(1)}`, `/media/${video}`, '']) {
			expect(() => resolve(ref), ref).toThrow('매체 참조 꼴이 맞지 않는다');
		}
	});
});

describe('아직 저장하지 않은 파일의 주소', () => {
	const [image, clip] = [`media:${hexOf('a')}`, `media:${hexOf('b')}`];
	const files = [
		new UnsavedFile(hashOf(hexOf('a')), new Blob(['그림'], { type: 'image/png' })),
		new UnsavedFile(hashOf(hexOf('b')), new Blob(['영상'], { type: 'video/mp4' }))
	];
	let old = new AbortController();
	afterEach(() => {
		old.abort();
		old = new AbortController();
		vi.unstubAllGlobals();
	});
	/** 만든 주소의 차례와 거둔 주소를 본다 */
	function open() {
		let next = 0;
		const release = vi.fn();
		vi.stubGlobal('URL', { createObjectURL: () => 'blob:' + ++next, revokeObjectURL: release });
		return { release, media: unsavedMediaResolver(hubMediaResolver()) };
	}

	it('편집기가 넘긴 파일은 그 파일로 그리고, 넘기지 않은 매체는 허브 주소로 그린다', () => {
		const { media } = open();
		const { signal } = old;
		expect(media.resolve(image, signal)).toBe(`/media/${hexOf('a')}`);
		media.replace(files);
		expect(media.resolve(clip, signal)).toBe('blob:1');
		expect(media.resolve(image, signal)).toBe('blob:2#image');
		expect(media.resolve(image, signal)).toBe('blob:2#image');
		expect(media.resolve(`media:${hexOf('c')}`, signal)).toBe(`/media/${hexOf('c')}`);
	});

	it('저장한 뒤에도 그리던 구간의 주소는 그대로 두고, 새로 올린 구간부터 허브 주소를 준다', () => {
		const { media, release } = open();
		media.replace(files);
		const shown = media.resolve(image, old.signal);
		media.replace([]);
		expect(media.resolve(image, old.signal)).toBe(shown);
		// 장면이 구간의 신호 없이 다시 묻는 때도 같다.
		expect(media.resolve(image)).toBe(shown);
		old.abort();
		expect(release.mock.calls).toEqual([['blob:1']]);
		expect(media.resolve(image, new AbortController().signal)).toBe(`/media/${hexOf('a')}`);
	});

	it('구간 없이 주소만 견줄 때는 거둘 사람이 없는 주소를 만들지 않는다', () => {
		const { media } = open();
		media.replace(files);
		expect(media.resolve(image)).toBe(`/media/${hexOf('a')}`);
	});

	it('아직 화면에 없는 그림도 영상으로 읽지 않는다', async () => {
		const read = (url: string) => readSource(url, new AbortController().signal, () => '', () => false, false);
		expect(await read('blob:1#image')).toEqual({ video: false, url: 'blob:1#image' });
		expect(await read('blob:1')).toEqual({ video: true, url: 'blob:1' });
	});
});

describe('구운 HTML의 영상 주소', () => {
	it.each([true, false])('내장 영상에 다시 들어와도 모든 바이트를 그대로 읽는다 (fromBase64 지원 %s)', async (native) => {
		const prior = Object.getOwnPropertyDescriptor(Uint8Array, 'fromBase64');
		const blobs: Blob[] = [];
		vi.stubGlobal('URL', { createObjectURL: (blob: Blob) => 'blob:' + blobs.push(blob), revokeObjectURL: vi.fn() });
		try {
			if (!native) Object.defineProperty(Uint8Array, 'fromBase64', { configurable: true, value: undefined });
			const hash = hexOf('a');
			const resolve = bakedMediaResolver({ [hash]: { type: 'video/mp4', base64: 'AP+AAg==' } });
			for (let i = 1; i <= 2; i++) {
				const owner = new AbortController();
				expect(resolve('media:' + hash, owner.signal)).toBe('blob:' + i);
				owner.abort();
			}
			for (const blob of blobs) {
				expect(blob.type).toBe('video/mp4');
				expect(new Uint8Array(await blob.arrayBuffer())).toEqual(new Uint8Array([0, 255, 128, 2]));
			}
		} finally {
			if (prior) Object.defineProperty(Uint8Array, 'fromBase64', prior);
			else Reflect.deleteProperty(Uint8Array, 'fromBase64');
			vi.unstubAllGlobals();
		}
	});

	it('같은 청크를 쓰는 두 구간의 실제 사용과 별도 준비를 해시별로 세고, 새 주소를 옛 구간 때문에 놓지 않는다', () => {
		let next = 0;
		const release = vi.fn();
		vi.stubGlobal('URL', { createObjectURL: () => 'blob:' + ++next, revokeObjectURL: release });
		try {
			const a = hexOf('a');
			const b = hexOf('b');
			const play = hexOf('c');
			const table = new DerivedMedia([a, b].map((key) => new DerivedOriginal(hashOf(key), hashOf(play), null)));
			const resolve = derivedMediaResolver(table, bakedMediaResolver({ [play]: { type: 'video/mp4', base64: 'AQID' } }));
			const scenes = sceneMedia(resolve);
			const first = new AbortController();
			const second = new AbortController();
			const show = (user: AbortController, hex: string) => scenes.using(user.signal, () => scenes.resolve('media:' + hex));
			expect(resolve('media:' + a, first.signal)).toBe('blob:1');
			expect(show(second, b)).toBe('blob:1');
			expect(show(first, a)).toBe('blob:1');
			expect(show(first, b)).toBe('blob:1');
			first.abort();
			expect(release).not.toHaveBeenCalled();
			second.abort();
			expect(release.mock.calls).toEqual([['blob:1']]);
			const old = new AbortController();
			expect(show(old, a)).toBe('blob:2');
			for (let trip = 0; trip < 2; trip++) {
				window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
				window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
				expect(show(old, b)).toBe('blob:2');
				expect(release.mock.calls).toEqual([['blob:1']]);
			}
			window.dispatchEvent(new Event('pagehide'));
			const fresh = new AbortController();
			expect(show(fresh, b)).toBe('blob:3');
			old.abort();
			expect(release.mock.calls).toEqual([['blob:1'], ['blob:2']]);
			fresh.abort();
			expect(release.mock.calls).toEqual([['blob:1'], ['blob:2'], ['blob:3']]);
		} finally {
			vi.unstubAllGlobals();
		}
	});
});
