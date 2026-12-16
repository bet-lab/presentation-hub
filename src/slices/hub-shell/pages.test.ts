import { describe, expect, it } from 'vitest';
import { DECKS, PAGES, SCENES, pageAt } from './pages.values.ts';

describe('페이지 목록', () => {
	it('이 단계의 페이지는 덱과 장면 둘이다', () => {
		expect(PAGES.map((page) => [page.id.name, page.label])).toEqual([
			['decks', '덱'],
			['scenes', '장면']
		]);
	});

	it('페이지마다 링크를 지을 경로 이름을 갖는다', () => {
		expect(DECKS.route.id).toBe('/(hub)/decks');
		expect(SCENES.route.id).toBe('/(hub)/scenes');
	});

	it('지금 페이지는 그 페이지의 경로 이름과 그 아래다', () => {
		expect(pageAt('/(hub)/decks')).toBe(DECKS);
		expect(pageAt('/(hub)/decks/[id]/edit')).toBe(DECKS);
		expect(pageAt('/(hub)/scenes')).toBe(SCENES);
	});

	it('이름이 앞만 같은 경로 이름, 목록에 없는 경로 이름, 경로 이름이 없는 화면은 지금 페이지가 아니다', () => {
		expect(pageAt('/(hub)/decksx')).toBeNull();
		expect(pageAt('/')).toBeNull();
		expect(pageAt('/decks/[id]/present')).toBeNull();
		expect(pageAt('/test-pages/embed')).toBeNull();
		expect(pageAt(null)).toBeNull();
	});
});
