import { describe, expect, it } from 'vitest';
import { ASSETS, DECKS, LIBRARY, PAGES, REQUESTS, SCENES, SLIDES, THEMES, choosingAt, pageAt, pagesIn, titleAt } from './pages.values.ts';

describe('페이지 목록', () => {
	it('실험의 메뉴는 덱, 슬라이드, 컴포넌트, 참고, 애셋, 테마, 요청이고 라이브에는 컴포넌트가 없다', () => {
		expect(pagesIn('workspace').map((page) => [page.id.name, page.label])).toEqual([
			['decks', '덱'],
			['slides', '슬라이드'],
			['scenes', '컴포넌트'],
			['library', '참고'],
			['assets', '애셋'],
			['themes', '테마'],
			['requests', '요청']
		]);
		expect(pagesIn('live')).toEqual(PAGES.filter((page) => page !== SCENES));
	});

	it('페이지마다 라이브와 작업 공간의 링크를 지을 경로 이름을 갖는다', () => {
		expect([REQUESTS.route.live.id, REQUESTS.route.workspace.id]).toEqual(['/(hub)/(live)/requests', '/(hub)/w/[name]/requests']);
		expect([DECKS.route.live.id, DECKS.route.workspace.id]).toEqual(['/(hub)/(live)/decks', '/(hub)/w/[name]/decks']);
		expect([LIBRARY.route.live.id, LIBRARY.route.workspace.id]).toEqual(['/(hub)/(live)/library', '/(hub)/w/[name]/library']);
		expect([ASSETS.route.live.id, ASSETS.route.workspace.id]).toEqual(['/(hub)/(live)/assets', '/(hub)/w/[name]/assets']);
		expect([SLIDES.route.live.id, SLIDES.route.workspace.id]).toEqual(['/(hub)/(live)/slides', '/(hub)/w/[name]/slides']);
		// 라이브에 없는 장면 화면에서 라이브로 가면 슬라이드 모음이 열린다
		expect([SCENES.route.live.id, SCENES.route.workspace.id]).toEqual(['/(hub)/(live)/slides', '/(hub)/w/[name]/scenes']);
	});

	it('지금 페이지는 그 페이지의 경로 이름과 그 아래다', () => {
		expect(pageAt('/(hub)/(live)/decks')).toBe(DECKS);
		expect(pageAt('/(hub)/(live)/decks/[id]/edit')).toBe(DECKS);
		expect(pageAt('/(hub)/(live)/themes')).toBe(THEMES);
		expect(pageAt('/(hub)/(live)/library')).toBe(LIBRARY);
		expect(pageAt('/(hub)/(live)/assets')).toBe(ASSETS);
		expect(pageAt('/(hub)/(live)/slides')).toBe(SLIDES);
		expect(SCENES.route.is('/(hub)/(live)/slides')).toBe(false);
	});

	it('바로 그 페이지인지는 아래에 있는 편집 화면이나 최종본과 가린다', () => {
		for (const route of ['/(hub)/(live)/decks', '/(hub)/w/[name]/decks']) expect(DECKS.route.is(route)).toBe(true);
		for (const route of ['/(hub)/(live)/decks/[id]/edit', '/(hub)/w/[name]/decks/[id]/edit', '/(hub)/(live)/decks/finals', '/(hub)/(live)/slides', null]) {
			expect(DECKS.route.is(route)).toBe(false);
		}
	});

	it('작업 공간 화면에서도 지금 페이지를 안다', () => {
		expect(pageAt('/(hub)/w/[name]/decks')).toBe(DECKS);
		expect(pageAt('/(hub)/w/[name]/decks/[id]/edit')).toBe(DECKS);
		expect(pageAt('/(hub)/w/[name]/library')).toBe(LIBRARY);
		expect(pageAt('/(hub)/w/[name]/assets')).toBe(ASSETS);
		expect(pageAt('/(hub)/w/[name]/slides')).toBe(SLIDES);
		expect(pageAt('/(hub)/w/[name]/scenes')).toBe(SCENES);
	});

	it('머리줄의 제목은 페이지의 이름이고, 목록에 없는 비교 화면은 제 이름을 갖는다', () => {
		expect(titleAt('/(hub)/w/[name]/requests')).toBe('요청');
		expect(titleAt('/(hub)/w/[name]/changes')).toBe('바뀐 슬라이드');
		expect(pageAt('/(hub)/w/[name]/changes')).toBeNull();
		expect(titleAt('/(hub)/(live)/decks/finals')).toBe('최종본');
		expect(titleAt(null)).toBe('');
	});

	it('덱의 버전 고르기 화면은 덱 페이지 안에 있고 제 이름을 갖는다', () => {
		for (const route of ['/(hub)/(live)/decks/[id]/versions', '/(hub)/w/[name]/decks/[id]/versions']) {
			expect([choosingAt(route), titleAt(route), pageAt(route)]).toEqual([true, '버전 고르기', DECKS]);
		}
		for (const route of ['/(hub)/(live)/decks/[id]/edit', '/(hub)/(live)/slides/[id]/versions', '/(hub)/(live)/decks', null]) expect(choosingAt(route)).toBe(false);
	});

	it('이름이 앞만 같은 경로 이름, 목록에 없는 경로 이름, 경로 이름이 없는 화면은 지금 페이지가 아니다', () => {
		expect(pageAt('/(hub)/(live)/decksx')).toBeNull();
		expect(pageAt('/(hub)/w/[name]/scenesx')).toBeNull();
		expect(pageAt('/(hub)/decks')).toBeNull();
		expect(pageAt('/w/[name]')).toBeNull();
		expect(pageAt('/w/[name]/decks/[id]/present')).toBeNull();
		expect(pageAt('/')).toBeNull();
		expect(pageAt('/decks/[id]/present')).toBeNull();
		expect(pageAt('/test-pages/embed')).toBeNull();
		expect(pageAt(null)).toBeNull();
	});
});
