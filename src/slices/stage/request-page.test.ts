import { describe, expect, it, vi } from 'vitest';
import { comparisonAddress, openUpdate } from './request-page.client.ts';

const path = '/w/practice/decks/demo/present';
const page = 'https://hub.test' + path;
const hash = '#s=' + 'b'.repeat(32) + '&at=5';

describe('요청한 새 내용 열기', () => {
	it('비교는 주소를 바꾸지 않고, 새 내용을 보기로 하면 저장본 조건만 떼고 두 창의 연결과 자리를 잇는다', () => {
		const href = page + '?saved=' + 'f'.repeat(64) + '&mode=talk' + hash;
		const location = { href, reload: vi.fn(), replace: vi.fn() };
		expect(comparisonAddress(location)).toBe(path + '?mode=talk');
		expect(location.href).toBe(href);
		expect(location.replace).not.toHaveBeenCalled();
		openUpdate(location);
		expect(location.replace).toHaveBeenCalledWith(page + '?mode=talk' + hash);
		expect(location.reload).not.toHaveBeenCalled();
	});

	it.each(['', '?copy=' + 'a'.repeat(64)])('조건 없는 주소와 사본을 그대로 다시 부른다 (%s)', (query) => {
		const location = { href: page + query + hash, reload: vi.fn(), replace: vi.fn() };
		expect(comparisonAddress(location)).toBe(path + query);
		openUpdate(location);
		expect(location.reload).toHaveBeenCalledOnce();
		expect(location.replace).not.toHaveBeenCalled();
	});
});
