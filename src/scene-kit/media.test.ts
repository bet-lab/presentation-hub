import { beforeEach, describe, expect, it, vi } from 'vitest';

const REF = `media:${'a'.repeat(64)}`;

// 해석기는 모듈 안의 값 하나라 시험마다 모듈을 새로 불러온다
async function load() {
	vi.resetModules();
	return import('./media.ts');
}

describe('media', () => {
	beforeEach(() => vi.resetModules());

	it('해석기를 걸기 전에 mediaUrl 을 부르면 던진다', async () => {
		const { mediaUrl } = await load();
		expect(() => mediaUrl(REF)).toThrow();
	});

	it('mediaUrl 은 걸어 둔 해석기의 답을 돌려준다', async () => {
		const { configureMedia, mediaUrl } = await load();
		configureMedia((ref) => `/m/${ref.slice(6)}.png`);
		expect(mediaUrl(REF)).toBe(`/m/${'a'.repeat(64)}.png`);
	});

	it.each([
		['접두사가 없다', 'a'.repeat(64)],
		['63자', `media:${'a'.repeat(63)}`],
		['65자', `media:${'a'.repeat(65)}`],
		['대문자', `media:${'A'.repeat(64)}`],
		['16진수가 아니다', `media:${'g'.repeat(64)}`],
		['빈 문자열', '']
	])('media:<64자 16진수> 가 아닌 참조는 던진다: %s', async (_name, ref) => {
		const { configureMedia, mediaUrl } = await load();
		configureMedia((r) => r);
		expect(() => mediaUrl(ref)).toThrow();
	});

	it('configureMedia 전에는 올바른 참조도 던진다', async () => {
		const { mediaUrl } = await load();
		expect(() => mediaUrl(REF)).toThrow(/configureMedia/);
	});

	it('문자열이 아닌 값은 문자열로 바뀌어 통과하지 않고 던진다', async () => {
		const { configureMedia, mediaUrl } = await load();
		configureMedia((r) => r);
		expect(() => mediaUrl([REF] as never)).toThrow();
		expect(() => mediaUrl({ toString: () => REF } as never)).toThrow();
	});
});
