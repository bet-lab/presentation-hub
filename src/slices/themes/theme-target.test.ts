/** 비교·확대·검색에서 대상 덱·적용 범위·슬라이드/장면 위치·견본 쓰기 금지와 /stops 기반 폴백·검색 중 미리보기 유지를 검증한다. */
import { afterEach, expect, it, vi } from 'vitest';
import { showThemes } from './compare-harness.svelte.ts';
import { legacyTheme } from './theme.wire.ts';

const { showResult, showWorking, hideResult } = vi.hoisted(() => ({
	showResult: vi.fn<(message: string, o?: { action?: { run: () => void } }) => void>(),
	showWorking: vi.fn<(id: string, message: string) => void>(),
	hideResult: vi.fn<(id: string) => void>()
}));

vi.mock('$app/paths', () => ({
	resolve: (route: string, params?: { id?: string; name?: string }) => {
		let path = route.replace('/(hub)/(live)', '').replace('/(hub)', '');
		if (params?.name) path = path.replace('[name]', params.name);
		if (params?.id) path = path.replace('[id]', params.id);
		return path;
	}
}));
vi.mock('$hub-ui/parts/result-toast.ts', () => ({ showResult, showWorking, hideResult }));

afterEach(() => {
	vi.unstubAllGlobals();
	showResult.mockClear();
	showWorking.mockClear();
	hideResult.mockClear();
});

const TAG = '"' + '0'.repeat(64) + '"';
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const nothing = async () => {};

const PAGES_DECK = {
	id: 'pages',
	title: '세포 자동자를 알린 세 편의 글',
	segmentCount: 9,
	stops: 11,
	slideStops: [1, 1, 3, 1, 1, 1, 1, 1, 1]
};

const SPECIMEN_SLIDE_STOPS = [1, 1, 1, 1, 1, 3];

type SlideStopsOption = number[] | null | undefined;

async function mountScreen(options: {
	query: string;
	writable?: boolean;
	deckTitle?: string;
	nightName?: string;
	stops?: number;
	slideStops?: SlideStopsOption;
	specimenSlideStops?: SlideStopsOption;
	decksStatus?: number;
	stopsStatus?: number;
}) {
	const {
		query,
		writable = true,
		deckTitle = PAGES_DECK.title,
		nightName = '밤의 시야',
		stops = PAGES_DECK.stops,
		decksStatus = 200,
		stopsStatus = 200
	} = options;
	const slideStops = 'slideStops' in options ? options.slideStops : PAGES_DECK.slideStops;
	const specimenSlideStops = 'specimenSlideStops' in options ? options.specimenSlideStops : SPECIMEN_SLIDE_STOPS;
	let currentTheme = 'default';
	const puts: { url: string; theme: string }[] = [];
	const moves: string[] = [];
	const fetched: string[] = [];

	vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
		fetched.push(url);
		if (url === '/api/themes') {
			return Response.json({
				themes: [
					{ ...legacyTheme('default'), name: 'default' },
					{ ...legacyTheme('paper-register'), name: '종이 색인', status: 'candidate' },
					{ ...legacyTheme('night-field'), name: nightName, status: 'candidate' }
				],
				reasons: { v: 1, like: [], dislike: [] },
				issues: [],
				decks: [{ id: 'pages', theme: currentTheme }],
				writable,
				held: false
			});
		}
		if (url === '/decks.json') {
			if (decksStatus !== 200) return Response.json({}, { status: decksStatus });
			return Response.json({ decks: [{ id: 'pages', title: deckTitle, segmentCount: PAGES_DECK.segmentCount }] });
		}
		if (url === '/decks/pages/stops') {
			if (stopsStatus !== 200) return Response.json({}, { status: stopsStatus });
			return Response.json({
				title: deckTitle,
				canvas: { w: 1280, h: 720 },
				stops,
				...(slideStops !== undefined ? { slideStops } : {}),
				generation: 'gen1',
				input: 'in1'
			});
		}
		if (url === '/themes/specimen/stops') {
			if (stopsStatus !== 200) return Response.json({}, { status: stopsStatus });
			return Response.json({
				title: '테마 견본 덱',
				canvas: { w: 1280, h: 720 },
				stops: 8,
				...(specimenSlideStops !== undefined ? { slideStops: specimenSlideStops } : {}),
				generation: 'gen1',
				input: 'spec1'
			});
		}
		if (url === '/api/decks/pages') {
			if (init?.method !== 'PUT') {
				return Response.json(
					{ v: 1, id: 'pages', title: deckTitle, theme: currentTheme, segments: [] },
					{ headers: { etag: TAG, 'x-deck-writable': writable ? '1' : '0' } }
				);
			}
			const parsed: { theme: string } = JSON.parse(String(init.body));
			puts.push({ url, theme: parsed.theme });
			currentTheme = parsed.theme;
			return new Response(null, { status: 204 });
		}
		return Response.json({}, { status: 404 });
	});
	vi.stubGlobal('ResizeObserver', function observer() { return { observe() {}, unobserve() {}, disconnect() {} }; });
	vi.stubGlobal('IntersectionObserver', function observer() { return { observe() {}, unobserve() {}, disconnect() {} }; });
	vi.stubGlobal('EventSource', { CLOSED: 2 });

	const idle = { base: null, remote: null, draft: null, editable: false, saving: false, saved: false, failure: '', readError: '' };
	const mounted = showThemes({
		eventsUrl: '/events',
		query,
		move: async (search) => {
			moves.push(search);
			mounted.look(search);
		},
		refresh: nothing,
		pending: false,
		generation: { id: 'gen1', scenes: [], themeErrors: [] },
		openEditor: () => ({ ...idle, change: vi.fn(), discard: vi.fn(), refresh: nothing, reload: nothing, submit: nothing }),
		keepDrafts: vi.fn(),
		openEvents: () => Object.assign(new EventTarget(), { readyState: 1, close() {} }),
		watchPicture: () => () => {},
		format: () => null,
		readDirectory: () => null
	});
	await settle();
	await settle();
	return { ...mounted, puts, moves, fetched, getTheme: () => currentTheme };
}

it('비교와 확대 화면 모두에서 대상 덱명·전체 범위·현재/후보 테마·슬라이드/장면 위치와 편집기 복귀 링크를 보여 준다', async () => {
	const screen = await mountScreen({ query: '?deck=pages&segment=life&beat=2&stop=4&theme=night-field' });
	const { target, close, puts, fetched } = screen;
	expect(fetched.some((url) => url.includes('/slides.json'))).toBe(false);

	const stopSelect = target.querySelector<HTMLSelectElement>('select[aria-label="장면 선택"]');
	expect(stopSelect).not.toBeNull();
	const options = [...(stopSelect?.options ?? [])].map((option) => option.textContent);
	expect(options).toHaveLength(11);
	expect(options[0]).toBe('슬라이드 1 / 9 · 장면 1 / 1');
	expect(options[2]).toBe('슬라이드 3 / 9 · 장면 1 / 3');
	expect(options[3]).toBe('슬라이드 3 / 9 · 장면 2 / 3');
	expect(options[4]).toBe('슬라이드 3 / 9 · 장면 3 / 3');
	expect(options[5]).toBe('슬라이드 4 / 9 · 장면 1 / 1');
	expect(options[6]).toBe('슬라이드 5 / 9 · 장면 1 / 1');
	expect(stopSelect?.value).toBe('4');

	// 비교 화면 대상 요약 확인
	const compareSummary = target.querySelector('[data-target-summary="deck"]');
	expect(compareSummary?.textContent).toContain('세포 자동자를 알린 세 편의 글');
	expect(compareSummary?.textContent).toContain('슬라이드 9장 전체');
	expect(compareSummary?.textContent).toContain('현재 테마 · default');
	expect(compareSummary?.textContent).toContain('비교 중 · 밤의 시야');
	expect(compareSummary?.textContent).toContain('슬라이드 3 / 9 · 장면 3 / 3');
	const compareEdit = compareSummary?.querySelector<HTMLAnchorElement>('a');
	expect(compareEdit?.textContent).toBe('덱 편집 열기');
	expect(compareEdit?.getAttribute('href')).toBe('/decks/pages/edit?panel=deck&segment=life&beat=2');

	// 확대 화면 전환 뒤에도 대상 덱·범위·테마·위치·편집 링크가 유지되고 주 적용 버튼에 테마명이 붙는다
	screen.look('?deck=pages&segment=life&beat=2&stop=4&theme=night-field&large=1');
	await settle();
	const enlargedSummary = target.querySelector('[data-target-summary="deck"]');
	expect(enlargedSummary?.textContent).toContain('세포 자동자를 알린 세 편의 글');
	expect(enlargedSummary?.textContent).toContain('슬라이드 9장 전체');
	expect(enlargedSummary?.textContent).toContain('현재 default 테마');
	expect(enlargedSummary?.textContent).toContain('비교 중 밤의 시야');
	expect(enlargedSummary?.textContent).toContain('슬라이드 3 / 9 · 장면 3 / 3');
	expect(enlargedSummary?.textContent).toContain('전체 5 / 11');
	const enlargedEdit = enlargedSummary?.querySelector<HTMLAnchorElement>('a');
	expect(enlargedEdit?.getAttribute('href')).toBe('/decks/pages/edit?panel=deck&segment=life&beat=2');

	const applyBtn = target.querySelector<HTMLButtonElement>('[data-use="night-field"]');
	expect(applyBtn?.textContent?.trim()).toBe('밤의 시야 적용');
	expect(applyBtn?.getAttribute('aria-label')?.startsWith('밤의 시야 적용')).toBe(true);
	expect(applyBtn?.getAttribute('aria-label')).toContain('세포 자동자를 알린 세 편의 글');
	expect(applyBtn?.getAttribute('aria-label')).toContain('슬라이드 9장 전체');

	// 확대 화면에서 실제 적용 후 되돌리기까지 동작한다
	applyBtn?.click();
	await vi.waitFor(() => expect(target.querySelector('[data-using="night-field"]')).not.toBeNull());
	expect(puts).toEqual([{ url: '/api/decks/pages', theme: 'night-field' }]);
	const undo = showResult.mock.lastCall?.[1]?.action?.run;
	expect(undo).toBeTypeOf('function');
	undo?.();
	await vi.waitFor(() => expect(screen.getTheme()).toBe('default'));
	await close();
});

it('총 장면 수(11)가 같고 슬라이드별 분포만 다른 /stops 응답은 추가 /slides.json 없이 실제 분포대로 표시한다', async () => {
	const screen = await mountScreen({
		query: '?deck=pages&stop=4&theme=night-field',
		stops: 11,
		slideStops: [1, 1, 1, 1, 3, 1, 1, 1, 1]
	});
	const { target, close, fetched } = screen;
	expect(fetched.some((url) => url.includes('/slides.json'))).toBe(false);

	const options = [...(target.querySelector<HTMLSelectElement>('select[aria-label="장면 선택"]')?.options ?? [])]
		.map((option) => option.textContent);
	expect(options[2]).toBe('슬라이드 3 / 9 · 장면 1 / 1');
	expect(options[4]).toBe('슬라이드 5 / 9 · 장면 1 / 3');
	expect(options[6]).toBe('슬라이드 5 / 9 · 장면 3 / 3');
	expect(target.querySelector('[data-target-position]')?.textContent).toContain('슬라이드 5 / 9 · 장면 1 / 3');
	await close();
});

it('구버전 누락·null·잘못된 총합·거대 값과 /decks.json·/stops 오류에서 안전하게 폴백한다', async () => {
	for (const badSlideStops of [undefined, null, [1, 2], [1_000_000_000]]) {
		const screen = await mountScreen({
			query: '?deck=pages&stop=4&theme=night-field',
			stops: 11,
			slideStops: badSlideStops
		});
		const options = [...(screen.target.querySelector<HTMLSelectElement>('select[aria-label="장면 선택"]')?.options ?? [])]
			.map((option) => option.textContent);
		expect(options).toHaveLength(11);
		expect(options[4]).toBe('장면 5 / 11');
		expect(screen.target.querySelector('[data-target-position]')?.textContent?.trim()).toBe('장면 5 / 11');
		await screen.close();
	}

	// 견본에서도 slideStops 누락 시 임의 개수 대신 총 장면 번호와 일반 견본 안내로 후퇴한다
	const legacySpecimen = await mountScreen({
		query: '?theme=night-field&large=1',
		specimenSlideStops: undefined
	});
	const specimenSummary = legacySpecimen.target.querySelector('[data-target-summary="specimen"]');
	expect(specimenSummary?.textContent).toContain('견본 덱');
	expect(specimenSummary?.textContent).not.toContain('견본 슬라이드 6장');
	expect(legacySpecimen.target.querySelector('[data-target-position]')?.textContent?.trim()).toBe('장면 1 / 8');
	await legacySpecimen.close();

	// /decks.json 실패 시에도 /stops 가 준 원래 제목과 slideStops 로 대상과 위치를 유지한다
	const decksFailed = await mountScreen({
		query: '?deck=pages&stop=4&theme=night-field',
		decksStatus: 500
	});
	expect(decksFailed.target.textContent).toContain('덱 목록을 불러오지 못했습니다.');
	expect(decksFailed.target.querySelector('[data-target-deck]')?.textContent).toBe(PAGES_DECK.title);
	expect(decksFailed.target.querySelector('[data-target-position]')?.textContent).toContain('슬라이드 3 / 9 · 장면 3 / 3');
	await decksFailed.close();

	// /stops 자체가 실패하면 오류를 알리고 장면을 열지 않는다
	const stopsFailed = await mountScreen({
		query: '?deck=pages&stop=4&theme=night-field',
		stopsStatus: 500
	});
	expect(stopsFailed.target.textContent).toContain('장면 목록을 불러오지 못했습니다.');
	expect(stopsFailed.target.querySelector<HTMLSelectElement>('select[aria-label="장면 선택"]')?.disabled).toBe(true);
	await stopsFailed.close();
});

it('검색 중에도 비교 기준과 미리보기를 유지하고, 결과를 고르기 전에는 대상을 바꾸지 않는다', async () => {
	const screen = await mountScreen({ query: '?deck=pages&stop=4&theme=paper-register' });
	const { target, close, moves, puts } = screen;
	const input = target.querySelector<HTMLInputElement>('input[aria-label="테마 검색"]');
	expect(input).not.toBeNull();
	if (!input) return;

	input.value = '밤의 시야';
	input.dispatchEvent(new Event('input', { bubbles: true }));
	await settle();

	// 비교 보드와 대상 요약이 사라지지 않고, 선택 전에는 URL/테마 변경이나 쓰기가 없다
	expect(target.querySelector('[data-board]')).not.toBeNull();
	expect(target.querySelectorAll('[data-theme-row]').length).toBeGreaterThanOrEqual(2);
	expect(target.querySelector('[data-target-summary="deck"]')?.textContent).toContain('비교 중 · 종이 색인');
	expect(moves).toEqual([]);
	expect(puts).toEqual([]);
	const results = target.querySelector('[aria-label="테마 검색 결과"]');
	expect(results?.textContent).toContain('1개');
	expect(results?.textContent).toContain('결과를 고르기 전까지 비교 대상은 바뀌지 않습니다.');

	// 일치하지 않는 검색어에서도 비교 보드가 유지된다
	input.value = '없는 테마';
	input.dispatchEvent(new Event('input', { bubbles: true }));
	await settle();
	expect(target.querySelector('[data-board]')).not.toBeNull();
	expect(target.querySelector('[aria-label="테마 검색 결과"]')?.textContent).toContain('검색에 맞는 테마가 없습니다.');
	expect(moves).toEqual([]);

	// 검색 결과를 직접 고를 때만 테마가 바뀐다
	input.value = '밤의 시야';
	input.dispatchEvent(new Event('input', { bubbles: true }));
	await settle();
	const matchBtn = [...target.querySelectorAll<HTMLButtonElement>('[aria-label="테마 검색 결과"] button')]
		.find((button) => button.textContent?.trim() === '밤의 시야');
	matchBtn?.click();
	await settle();
	expect(moves.map((m) => new URLSearchParams(m).get('theme'))).toEqual(['night-field']);
	expect(input.value).toBe('');
	expect(puts).toEqual([]);

	// 확대 화면에서도 검색 중 확대 미리보기와 대상 요약이 유지되고, Esc는 검색부터 닫는다
	screen.look('?deck=pages&stop=4&theme=night-field&large=1');
	await settle();
	const findToggle = target.querySelector<HTMLButtonElement>('button[aria-label="테마 찾기"]');
	findToggle?.click();
	await settle();
	const enlargedInput = target.querySelector<HTMLInputElement>('input[aria-label="테마 검색"]');
	expect(enlargedInput).not.toBeNull();
	if (enlargedInput) {
		enlargedInput.value = '종이 색인';
		enlargedInput.dispatchEvent(new Event('input', { bubbles: true }));
		await settle();
		expect(target.querySelector('[data-enlarged]')).not.toBeNull();
		expect(target.querySelector('[data-target-summary="deck"]')?.textContent).toContain('비교 중 밤의 시야');
		expect(target.querySelector('[aria-label="테마 검색 결과"]')?.textContent).toContain('종이 색인');
		enlargedInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		await settle();
		expect(enlargedInput.value).toBe('');
		// 두 번째 Esc는 검색 패널만 닫고 확대 보기는 유지한다
		enlargedInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		await settle();
		expect(target.querySelector('[data-enlarged]')).not.toBeNull();
		expect(target.querySelector('input[aria-label="테마 검색"]')).toBeNull();
	}
	await close();
});

it('견본 덱에서는 비교·확대 어디에도 적용 버튼을 노출하지 않고, 쓰기 가능할 때만 실제 덱을 고르게 한다', async () => {
	const writable = await mountScreen({ query: '?theme=night-field&large=1', writable: true });
	expect(writable.fetched.some((url) => url.includes('/slides.json'))).toBe(false);
	expect(writable.target.querySelector('[data-use]')).toBeNull();
	const specimenBar = writable.target.querySelector('[data-target-summary="specimen"]');
	expect(specimenBar?.textContent).toContain('테마 견본 덱');
	expect(specimenBar?.textContent).toContain('견본 슬라이드 6장');
	expect(specimenBar?.textContent).toContain('슬라이드 1 / 6 · 장면 1 / 1 · 표지');

	// 적용할 덱 선택을 눌러 실제 덱을 고르면 쓰기 없이 해당 덱으로 전환한다
	const chooseDeckBtn = [...writable.target.querySelectorAll<HTMLButtonElement>('button')]
		.find((button) => button.textContent?.trim() === '적용할 덱 선택');
	expect(chooseDeckBtn).toBeDefined();
	chooseDeckBtn?.click();
	await settle();
	const deckOption = [...writable.target.querySelectorAll<HTMLButtonElement>('[aria-label="적용할 덱 목록"] button')]
		.find((button) => button.textContent?.trim() === PAGES_DECK.title);
	deckOption?.click();
	await settle();
	expect(writable.puts).toEqual([]);
	expect(new URLSearchParams(writable.moves.at(-1)).get('deck')).toBe('pages');
	await writable.close();

	// 읽기 전용 견본에서는 덱 선택 버튼도 노출하지 않는다
	const readOnly = await mountScreen({ query: '?theme=night-field&large=1', writable: false });
	expect(readOnly.target.querySelector('[data-use]')).toBeNull();
	const roChoose = [...readOnly.target.querySelectorAll<HTMLButtonElement>('button')]
		.find((button) => button.textContent?.trim() === '적용할 덱 선택');
	expect(roChoose).toBeUndefined();
	await readOnly.close();
});

it('장면 선택 칸에서 숫자 키로 슬라이드 번호를 직접 이동하고, 긴 덱/테마 이름도 그대로 표시한다', async () => {
	const longDeck = '아주 긴 발표 자료 제목이 모바일과 데스크톱 폭에서 잘리지 않고 적용 대상을 분명히 보여 주는지 확인하는 덱';
	const longTheme = '아주 긴 후보 테마 이름으로 적용 버튼에서도 넘치지 않는지 확인';
	const screen = await mountScreen({
		query: '?deck=pages&stop=0&theme=night-field&large=1',
		deckTitle: longDeck,
		nightName: longTheme
	});
	const { target, close, moves } = screen;
	expect(target.querySelector('[data-target-deck]')?.textContent).toBe(longDeck);
	expect(target.querySelector('[data-use="night-field"]')?.textContent).toContain(longTheme);

	const stopSelect = target.querySelector<HTMLSelectElement>('select[aria-label="장면 선택"]');
	stopSelect?.dispatchEvent(new KeyboardEvent('keydown', { key: '3', bubbles: true, cancelable: true }));
	await settle();
	expect(new URLSearchParams(moves.at(-1)).get('stop')).toBe('2');

	stopSelect?.dispatchEvent(new KeyboardEvent('keydown', { key: '5', bubbles: true, cancelable: true }));
	await settle();
	expect(new URLSearchParams(moves.at(-1)).get('stop')).toBe('6');
	await close();
});
