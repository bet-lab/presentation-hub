import { describe, expect, it } from 'vitest';
import { DerivedMedia, DerivedOriginal } from './boot.model.ts';
import { MediaHash } from './canvas.values.ts';
import { derivedMediaResolver, hubMediaResolver } from './media.client.ts';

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
