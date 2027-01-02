/** 비교·확대·검색에서 대상 덱·적용 범위·슬라이드/장면 위치·견본 쓰기 금지와 /stops 기반 폴백·검색 중 미리보기 유지를 검증한다. */
import { afterEach, expect, it, vi } from 'vitest';
import { showThemes } from './compare-harness.svelte.ts';
import { legacyTheme } from './theme.wire.ts';

const { showResult, showWorking, hideResult, showFailure } = vi.hoisted(() => ({
	showFailure: vi.fn<(message: string, retry: () => void, label: string, id: string) => void>(),
	showResult: vi.fn<(message: string, o?: { action?: { run: () => void } }) => void>(),
	showWorking: vi.fn<(id: string, message: string) => void>(),
	hideResult: vi.fn<(id: string) => void>()
}));

vi.mock('$app/navigation', () => ({ snapshot: vi.fn(), goto: vi.fn() }));
vi.mock('$app/paths', () => ({
	resolve: (route: string, params?: { id?: string; name?: string }) => {
		let path = route.replace('/(hub)/(live)', '').replace('/(hub)', '');
		if (params?.name) path = path.replace('[name]', params.name);
		if (params?.id) path = path.replace('[id]', params.id);
		return path;
	}
}));
vi.mock('$hub-ui/parts/result-toast.ts', () => ({ showResult, showWorking, hideResult }));
vi.mock('$hub-ui/parts/failure-toast.ts', () => ({ showFailure, clearFailure: vi.fn() }));

afterEach(() => {
	sessionStorage.clear();
	vi.unstubAllGlobals();
	showResult.mockClear();
	showWorking.mockClear();
	hideResult.mockClear();
	showFailure.mockClear();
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

const SPECIMEN_SLIDE_STOPS = [1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 3];

const revisedTitle = '개정된 10장 발표';
const revisedDeck = () => Response.json({
	v: 1, id: 'pages', title: revisedTitle, theme: 'default', segments: Array.from({ length: 10 }, () => ({}))
}, { headers: { etag: TAG, 'x-deck-writable': '1' } });
const revisedStops = () => Response.json({
	title: revisedTitle, canvas: { w: 1280, h: 720 }, stops: 12,
	slideStops: [...PAGES_DECK.slideStops, 1], generation: 'gen1', input: 'in2'
});

type SlideStopsOption = number[] | null | undefined;

type DeckFixture = {
	id: string;
	title: string;
	segmentCount?: number;
	theme?: string;
	stops?: number;
	slideStops?: SlideStopsOption;
};

async function mountScreen(options: {
	query: string;
	workspace?: string;
	writable?: boolean;
	deckTitle?: string;
	nightName?: string;
	stops?: number;
	slideStops?: SlideStopsOption;
	specimenSlideStops?: SlideStopsOption;
	decksStatus?: number;
	stopsStatus?: number;
	extraDecks?: DeckFixture[];
	onStops?: (url: string) => Response | Promise<Response> | undefined;
	onThemes?: () => Response | Promise<Response> | undefined;
	onDeck?: () => Response | undefined;
	/** 이미 열린 공유 연결에는 새 구독 인사가 오지 않는다. */
	connecting?: boolean;
}) {
	const {
		query,
		writable = true,
		deckTitle = PAGES_DECK.title,
		nightName = '밤의 시야',
		stops = PAGES_DECK.stops,
		decksStatus = 200,
		stopsStatus = 200,
		extraDecks = [],
		onStops,
		onThemes
	} = options;
	const slideStops = 'slideStops' in options ? options.slideStops : PAGES_DECK.slideStops;
	const specimenSlideStops = 'specimenSlideStops' in options ? options.specimenSlideStops : SPECIMEN_SLIDE_STOPS;
	const deckThemesMap = new Map<string, string>([['pages', 'default']]);
	for (const extra of extraDecks) deckThemesMap.set(extra.id, extra.theme ?? 'default');
	const puts: { url: string; theme: string }[] = [];
	const moves: string[] = [];
	const fetched: string[] = [];
	const events = Object.assign(new EventTarget(), { readyState: options.connecting ? 0 : 1, close: vi.fn() });

	vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
		fetched.push(url);
		if (url === '/api/themes') {
			const custom = await onThemes?.();
			if (custom) return custom;
			return Response.json({
				themes: [
					{ ...legacyTheme('default'), name: 'default' },
					{ ...legacyTheme('paper-register'), name: '종이 색인', status: 'candidate' },
					{ ...legacyTheme('night-field'), name: nightName, status: 'candidate' }
				],
				reasons: { v: 1, like: [], dislike: [] },
				issues: [],
				decks: [...deckThemesMap.entries()].map(([id, theme]) => ({ id, theme })),
				writable,
				held: false
			}, { headers: { 'X-Hub-Event-Revision': 'current' } });
		}
		if (url === '/api/library') {
			return Response.json({ sets: [] });
		}
		if (url === '/decks.json') {
			if (decksStatus !== 200) return Response.json({}, { status: decksStatus });
			return Response.json({
				decks: [
					{ id: 'pages', title: deckTitle, segmentCount: PAGES_DECK.segmentCount },
					...extraDecks.map((extra) => ({ id: extra.id, title: extra.title, segmentCount: extra.segmentCount ?? PAGES_DECK.segmentCount }))
				]
			});
		}
		if (url.endsWith('/stops')) {
			const custom = await onStops?.(url);
			if (custom) return custom;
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
		const extraStops = extraDecks.find((extra) => url === `/decks/${extra.id}/stops`);
		if (extraStops) {
			if (stopsStatus !== 200) return Response.json({}, { status: stopsStatus });
			const extraSlideStops = 'slideStops' in extraStops ? extraStops.slideStops : PAGES_DECK.slideStops;
			return Response.json({
				title: extraStops.title,
				canvas: { w: 1280, h: 720 },
				stops: extraStops.stops ?? PAGES_DECK.stops,
				...(extraSlideStops !== undefined ? { slideStops: extraSlideStops } : {}),
				generation: 'gen1',
				input: `in-${extraStops.id}`
			});
		}
		if (url === '/themes/specimen/stops') {
			if (stopsStatus !== 200) return Response.json({}, { status: stopsStatus });
			return Response.json({
				title: '테마 견본 덱',
				canvas: { w: 1280, h: 720 },
				stops: 14,
				...(specimenSlideStops !== undefined ? { slideStops: specimenSlideStops } : {}),
				generation: 'gen1',
				input: 'spec1'
			});
		}
		if (url.startsWith('/api/decks/')) {
			const id = url.slice('/api/decks/'.length);
			if (!deckThemesMap.has(id)) return Response.json({}, { status: 404 });
			const targetTitle = id === 'pages' ? deckTitle : (extraDecks.find((e) => e.id === id)?.title ?? id);
			if (init?.method !== 'PUT') {
				const count = extraDecks.find((item) => item.id === id)?.segmentCount ?? PAGES_DECK.segmentCount;
				return options.onDeck?.() ?? Response.json(
					{ v: 1, id, title: targetTitle, theme: deckThemesMap.get(id), segments: Array.from({ length: count }, () => ({})) },
					{ headers: { etag: TAG, 'x-deck-writable': writable ? '1' : '0' } }
				);
			}
			const parsed: { theme: string } = JSON.parse(String(init.body));
			puts.push({ url, theme: parsed.theme });
			deckThemesMap.set(id, parsed.theme);
			return new Response(null, { status: 204 });
		}
		return Response.json({}, { status: 404 });
	});
	vi.stubGlobal('ResizeObserver', function observer() { return { observe() {}, unobserve() {}, disconnect() {} }; });
	vi.stubGlobal('IntersectionObserver', function observer() { return { observe() {}, unobserve() {}, disconnect() {} }; });
	vi.stubGlobal('EventSource', { OPEN: 1, CLOSED: 2 });

	const idle = { base: null, remote: null, draft: null, editable: false, saving: false, saved: false, failure: '', readError: '' };
	const mounted = showThemes({
		eventsUrl: '/events',
		workspace: options.workspace ?? null, manage: vi.fn(),
		query,
		move: async (search) => {
			moves.push(search);
			mounted.look(search);
		},
		refresh: nothing,
		pending: false,
		generation: { id: 'gen1', scenes: [], themeErrors: [], themeStyles: {} },
		openEditor: () => ({ ...idle, change: vi.fn(), discard: vi.fn(), refresh: nothing, reload: nothing, submit: nothing }),
		keepDrafts: vi.fn(),
		openEvents: () => events,
		watchPicture: () => () => {},
		format: () => null,
		readDirectory: () => ({ sets: [] })
	});
	await settle();
	await settle();
	return { ...mounted, puts, moves, fetched, events, getTheme: (id = 'pages') => deckThemesMap.get(id) };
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
	expect(specimenSummary?.textContent).not.toContain('견본 슬라이드 11장');
	expect(legacySpecimen.target.querySelector('[data-target-position]')?.textContent?.trim()).toBe('장면 1 / 14');
	await legacySpecimen.close();

	// /decks.json 실패 시에도 /stops 가 준 원래 제목과 slideStops 로 대상과 위치를 유지한다
	const decksFailed = await mountScreen({
		query: '?deck=pages&stop=4&theme=night-field',
		decksStatus: 500
	});
	expect(decksFailed.target.textContent).toContain('덱 목록을 불러오지 못했습니다.');
	expect(decksFailed.target.querySelector('[data-target-deck]')?.textContent).toBe(PAGES_DECK.title);
	expect(decksFailed.target.querySelector('[data-target-deck-id="pages"]')?.textContent).toContain('ID pages');
	expect(decksFailed.target.querySelector('[data-target-position]')?.textContent).toContain('슬라이드 3 / 9 · 장면 3 / 3');
	decksFailed.look('?deck=pages&stop=4&theme=night-field&large=1');
	await settle();
	expect(decksFailed.target.querySelector('[data-target-deck-id="pages"]')?.textContent).toContain('ID pages');
	expect(decksFailed.target.querySelector('[data-use="night-field"]')?.getAttribute('aria-label')).toContain('ID pages');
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

it('비교 화면의 견본 요약은 가운뎃점 양쪽을 띄워 읽힌다', async () => {
	const screen = await mountScreen({ query: '?theme=night-field&stop=1' });
	expect(screen.target.querySelector('[data-target-summary="specimen"]')?.textContent?.trim())
		.toMatch(/^견본 덱 · 슬라이드 \d+장 · 비교 중 · 밤의 시야 · 슬라이드 2 \/ \d+ · 장면 1 \/ 1 · 두 단 \(전체 2\/\d+\)$/);
	await screen.close();
});

it('견본 덱에서는 비교·확대 어디에도 적용 버튼을 노출하지 않고, 쓰기 가능할 때만 실제 덱을 고르게 한다', async () => {
	const writable = await mountScreen({ query: '?theme=night-field&large=1', writable: true });
	expect(writable.fetched.some((url) => url.includes('/slides.json'))).toBe(false);
	expect(writable.target.querySelector('[data-use]')).toBeNull();
	const specimenBar = writable.target.querySelector('[data-target-summary="specimen"]');
	expect(specimenBar?.textContent).toContain('테마 견본 덱');
	expect(specimenBar?.textContent).toContain('슬라이드 추가');
	expect(specimenBar?.textContent).toContain('견본 슬라이드 11장');
	expect(specimenBar?.textContent).toContain('슬라이드 1 / 11 · 장면 1 / 1 · 표지');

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

const query = '?deck=pages&stop=4&theme=night-field';
const applyButton = (target: HTMLElement) => target.querySelector<HTMLButtonElement>('[data-use="night-field"]');

it('첫 연결과 구독 판 확인 사이에는 적용하지 않고 놓친 변경을 다시 읽은 뒤에만 연다', async () => {
	let edited = false;
	const { target, events, puts, close } = await mountScreen({
		query, connecting: true, onStops: () => edited ? revisedStops() : undefined, onDeck: revisedDeck
	});
	const apply = () => applyButton(target);
	expect(apply()?.disabled).toBe(true);
	edited = true;
	events.dispatchEvent(new Event('open'));
	await settle();
	expect(apply()?.disabled).toBe(true);
	apply()?.click();
	expect(puts).toHaveLength(0);
	events.dispatchEvent(new MessageEvent('subscribed', { lastEventId: 'greeting:newer' }));
	await vi.waitFor(() => expect(apply()?.disabled).toBe(false));
	expect(target.querySelector('[data-target-summary]')?.textContent).toContain('슬라이드 10장 전체');
	expect(puts).toHaveLength(0);
	await close();
});

it.each(['decks', 'library'])('구독 인사를 대조하는 중 %s 알림을 받으면 느린 첫 목록을 기다리지 않고 장면과 목록을 갱신한다', async (kind) => {
	const first = Promise.withResolvers<Response>();
	let initial = true;
	let edited = false;
	const { target, events, close, fetched } = await mountScreen({
		query, connecting: true, onStops: () => edited ? revisedStops() : undefined,
		onThemes: () => { if (initial) { initial = false; return first.promise; } }
	});
	edited = true;
	events.dispatchEvent(new Event('open'));
	events.dispatchEvent(new MessageEvent('subscribed', { lastEventId: 'greeting:newer' }));
	events.dispatchEvent(new MessageEvent('decks', { lastEventId: 'greeting:newer' }));
	events.dispatchEvent(new MessageEvent(kind, { lastEventId: 'second' }));
	await vi.waitFor(() => expect(applyButton(target)?.disabled).toBe(false));
	expect(target.querySelector('[data-target-summary]')?.textContent).toContain('슬라이드 10장 전체');
	first.resolve(Response.json({}, { status: 503 }));
	await settle();
	expect(fetched.filter((url) => url.endsWith('/stops'))).toHaveLength(2);
	expect(fetched.filter((url) => url === '/api/themes')).toHaveLength(2);
	expect(applyButton(target)?.disabled).toBe(false);
	await close();
});

it('첫 목록을 기다리다 끊겨도 재구독 뒤 받은 덱과 자료 목록을 쓰며 늦은 첫 응답이 잠금을 바꾸지 않는다', async () => {
	const first = Promise.withResolvers<Response>();
	let initial = true;
	let edited = false;
	const { target, events, close, fetched } = await mountScreen({
		query, connecting: true, onStops: () => edited ? revisedStops() : undefined,
		onThemes: () => { if (initial) { initial = false; return first.promise; } }
	});
	const connect = () => {
		events.dispatchEvent(new Event('open'));
		events.dispatchEvent(new MessageEvent('subscribed', { lastEventId: 'greeting:current' }));
		events.dispatchEvent(new MessageEvent('decks', { lastEventId: 'greeting:current' }));
	};
	connect();
	events.dispatchEvent(new Event('error'));
	edited = true;
	connect();
	events.dispatchEvent(new MessageEvent('library', { lastEventId: 'second' }));
	await vi.waitFor(() => expect(applyButton(target)?.disabled).toBe(false));
	expect(target.querySelector('[data-target-summary]')?.textContent).toContain('슬라이드 10장 전체');
	first.resolve(Response.json({}, { status: 503 }));
	await settle();
	expect(fetched.filter((url) => url.endsWith('/stops'))).toHaveLength(2);
	expect(fetched.filter((url) => url === '/api/themes')).toHaveLength(3);
	expect(applyButton(target)?.disabled).toBe(false);
	await close();
});

it('실패 알림을 남기고 동명 덱으로 이동하면 다시 시도해도 어느 덱에도 쓰지 않는다', async () => {
	const screen = await mountScreen({
		query, decksStatus: 503, extraDecks: [{ id: 'twin', title: PAGES_DECK.title }],
		onDeck: () => Response.json({}, { status: 503 })
	});
	expect(screen.target.querySelector('[data-target-deck-id="pages"]')).not.toBeNull();
	applyButton(screen.target)?.click();
	await vi.waitFor(() => expect(showFailure.mock.lastCall?.[2]).toBe('다시 시도'));
	const retry = showFailure.mock.lastCall?.[1];
	screen.look('?deck=twin&theme=night-field&large=1');
	await vi.waitFor(() => expect(screen.target.querySelector('[data-target-deck-id="twin"]')).not.toBeNull());
	await vi.waitFor(() => expect(applyButton(screen.target)?.disabled).toBe(false));
	expect(applyButton(screen.target)?.getAttribute('aria-label')).toContain('ID twin');
	const moves = screen.moves.slice();
	retry?.();
	await settle();
	expect(showFailure).toHaveBeenCalledTimes(1);
	expect(showResult.mock.lastCall?.[0]).toContain('(pages)’ 덱의 테마를 바꾸지 않았습니다.');
	expect(showResult.mock.lastCall?.[1]?.action).toBeUndefined();
	expect(screen.moves).toEqual(moves);
	expect(screen.fetched.filter((url) => url.startsWith('/api/decks/'))).toEqual(['/api/decks/pages']);
	expect(screen.puts).toEqual([]);
	await screen.close();
});

it.each(['같은 덱', '다른 덱', '화면을 닫은 뒤'])('범위 변경 알림의 다시 불러오기는 원래 덱이 열려 있을 때만 동작한다 · %s', async (where) => {
	const screen = await mountScreen({
		query, extraDecks: [{ id: 'twin', title: '다른 덱' }], onDeck: revisedDeck
	});
	applyButton(screen.target)?.click();
	await vi.waitFor(() => expect(showFailure.mock.lastCall?.[2]).toBe('다시 불러오기'));
	expect(showFailure.mock.lastCall?.[0]).toBe('덱과 슬라이드 수를 다시 확인한 뒤 적용해 주세요.');
	const reload = showFailure.mock.lastCall?.[1];
	if (where === '다른 덱') {
		screen.look('?deck=twin&theme=night-field');
		await vi.waitFor(() => expect(screen.target.querySelector('[data-target-deck]')?.textContent).toBe('다른 덱'));
	} else if (where === '화면을 닫은 뒤') await screen.close();
	const moves = screen.moves.slice();
	const before = screen.fetched.length;
	reload?.();
	await settle();
	expect(screen.moves).toEqual(moves);
	expect(screen.puts).toEqual([]);
	expect(showFailure).toHaveBeenCalledTimes(1);
	if (where === '같은 덱') {
		expect(screen.fetched.slice(before)).toContain('/decks/pages/stops');
		expect(showResult).not.toHaveBeenCalled();
	} else {
		expect(screen.fetched).toHaveLength(before);
		expect(showResult.mock.lastCall?.[0]).toContain('해당 덱을 다시 열어 주세요.');
		expect(showResult.mock.lastCall?.[1]?.action).toBeUndefined();
	}
	if (where !== '화면을 닫은 뒤') await screen.close();
});

it.each(['알림 전', '재조회 실패', '새 범위 확인 후'])('9장에 대한 실패 알림의 다시 시도는 10장에 적용하지 않는다 · %s', async (when) => {
	let edit = false;
	const { target, events, puts, fetched, close } = await mountScreen({
		query, onDeck: () => edit ? revisedDeck() : Response.json({}, { status: 503 }),
		onStops: () => !edit ? undefined : when === '재조회 실패' ? Response.json({}, { status: 503 }) : revisedStops()
	});
	applyButton(target)?.click();
	await vi.waitFor(() => expect(showFailure.mock.lastCall?.[2]).toBe('다시 시도'));
	const retry = showFailure.mock.lastCall?.[1];
	edit = true;
	if (when !== '알림 전') {
		events.dispatchEvent(new MessageEvent('decks', { lastEventId: 'next' }));
		await settle();
		expect(applyButton(target)?.disabled).toBe(when === '재조회 실패');
	}
	retry?.();
	await vi.waitFor(() => expect(showFailure.mock.lastCall?.[0]).toContain('덱과 슬라이드 수를 다시 확인'));
	await settle();
	expect(fetched.filter((url) => url === '/api/decks/pages')).toHaveLength(when === '알림 전' ? 2 : 1);
	expect(puts).toEqual([]);
	if (when !== '재조회 실패') {
		expect(target.querySelector('[data-target-summary]')?.textContent).toContain('슬라이드 10장 전체');
		applyButton(target)?.click();
		await vi.waitFor(() => expect(puts).toHaveLength(1));
	}
	await close();
});

it('/stops 재조회 중이거나 실패·알림 단절일 때 마지막 미리보기는 유지하되 비교·확대 테마 적용을 모두 막고 성공 재조회로 복구한다', async () => {
	let mode: 'initial' | 'hold' | 'fail503' | 'updated10' = 'initial';
	let holdGate = Promise.withResolvers<Response>();

	const screen = await mountScreen({
		query: '?deck=pages&stop=4&theme=night-field',
		onDeck: () => mode === 'updated10' ? revisedDeck() : undefined,
		onStops: (url) => {
			if (url !== '/decks/pages/stops') return undefined;
			if (mode === 'initial') return undefined;
			if (mode === 'hold') return holdGate.promise;
			if (mode === 'fail503') return Response.json({}, { status: 503 });
			return revisedStops();
		}
	});
	const { target, close, puts, events } = screen;
	const applyButtons = () => [...target.querySelectorAll<HTMLButtonElement>('[data-use]')];
	expect(applyButtons().length).toBeGreaterThanOrEqual(2);
	expect(applyButtons().every((btn) => !btn.disabled)).toBe(true);

	// 다른 탭 변경 알림으로 /stops 재조회 진행 중: 비교·확대 모두 적용 차단
	mode = 'hold';
	holdGate = Promise.withResolvers<Response>();
	events.dispatchEvent(new MessageEvent('decks', { data: '{}', lastEventId: 'rev2' }));
	await settle();
	expect(applyButtons().every((btn) => btn.disabled)).toBe(true);
	expect(target.querySelector('[data-apply-blocked]')?.textContent).toContain('확인하는 중');
	applyButtons()[0]?.click();
	await settle();
	expect(puts).toEqual([]);

	// 재조회가 503으로 실패: 마지막 미리보기·이전 제목(9장)은 유지하되 비교·확대 모두 적용 차단, 이유와 기존 재시도 제공
	mode = 'fail503';
	holdGate.resolve(Response.json({}, { status: 503 }));
	await settle();
	await settle();
	expect(target.querySelector('[data-target-deck]')?.textContent).toBe(PAGES_DECK.title);
	expect(target.querySelector('[data-target-summary="deck"]')?.textContent).toContain('슬라이드 9장 전체');
	const alert = target.querySelector('[role="alert"]');
	expect(alert?.textContent).toContain('마지막으로 확인한 덱');
	const retryBtn = [...(alert?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find((b) => b.textContent?.trim() === '다시 불러오기');
	expect(retryBtn).toBeDefined();
	const blockNote = target.querySelector('[data-apply-blocked]');
	expect(blockNote?.textContent).toContain('적용할 수 없습니다');
	for (const btn of applyButtons()) {
		expect(btn.disabled).toBe(true);
		expect(btn.getAttribute('aria-describedby')).toBe(blockNote?.id);
	}

	// 확대 모드로 전환해도 이전 제목·미리보기는 유지되고 주 적용 단추는 여전히 막힌다
	screen.look('?deck=pages&stop=4&theme=night-field&large=1');
	await settle();
	expect(target.querySelector('[data-stage]')).not.toBeNull();
	expect(target.querySelector('[data-target-deck]')?.textContent).toBe(PAGES_DECK.title);
	const enlargedApply = target.querySelector<HTMLButtonElement>('[data-use="night-field"]');
	expect(enlargedApply?.disabled).toBe(true);
	enlargedApply?.click();
	await settle();
	expect(puts).toEqual([]);

	// 성공 재조회(기존 다시 불러오기) 시 새 제목·10장으로 갱신되고 비교·확대 모두 적용 복구
	mode = 'updated10';
	const enlargedRetry = [...(target.querySelector('[role="alert"]')?.querySelectorAll<HTMLButtonElement>('button') ?? [])]
		.find((b) => b.textContent?.trim() === '다시 불러오기');
	enlargedRetry?.click();
	await settle();
	await settle();
	expect(target.querySelector('[role="alert"]')).toBeNull();
	expect(target.querySelector('[data-apply-blocked]')).toBeNull();
	expect(target.querySelector('[data-target-deck]')?.textContent).toBe('개정된 10장 발표');
	expect(target.querySelector('[data-target-summary="deck"]')?.textContent).toContain('슬라이드 10장 전체');
	const recoveredApply = target.querySelector<HTMLButtonElement>('[data-use="night-field"]');
	expect(recoveredApply?.disabled).toBe(false);
	recoveredApply?.click();
	await vi.waitFor(() => expect(target.querySelector('[data-using="night-field"]')).not.toBeNull());
	expect(puts).toEqual([{ url: '/api/decks/pages', theme: 'night-field' }]);

	// 알림 연결 단절 시에도 적용이 막히고 재연결(open) 후 복구된다
	screen.look('?deck=pages&stop=4&theme=paper-register');
	await settle();
	events.dispatchEvent(new Event('error'));
	await settle();
	expect(target.querySelector<HTMLButtonElement>('[data-use="paper-register"]')?.disabled).toBe(true);
	expect(target.querySelector('[data-apply-blocked]')?.textContent).toContain('변경 알림');
	events.dispatchEvent(new Event('open'));
	await settle();
	await settle();
	expect(target.querySelector<HTMLButtonElement>('[data-use="paper-register"]')?.disabled).toBe(false);
	await close();
});

it('제목과 장수가 같은 두 덱은 긴 제목과 긴 ID에서도 견본 선택·옵션·두 모드 요약·적용 접근성 이름에 실제 ID를 줄바꿈해 보이고 고유 제목은 유지한다', async () => {
	const dupTitle = '아주 긴 중복 발표 덱 제목이 좁은 화면과 선택 칸에서도 실제 덱 ID를 가리지 않고 식별되는지 확인하는 자료';
	const longId = 'research-intro-proposals-sustainability-modeling-2026-december';
	const screen = await mountScreen({
		query: '?theme=night-field&large=1',
		deckTitle: dupTitle,
		extraDecks: [
			{ id: longId, title: dupTitle, segmentCount: 9 },
			{ id: 'unique-deck', title: '고유한 덱 제목', segmentCount: 5, stops: 5, slideStops: [1, 1, 1, 1, 1] }
		]
	});
	const { target, close } = screen;

	// 확대 견본 선택 목록: 중복 덱은 줄바꿈 가능한 실제 ID를 보이고(shrink-0/nowrap 금지), 고유 덱은 제목만 보인다
	const chooseDeckBtn = [...target.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === '적용할 덱 선택');
	chooseDeckBtn?.click();
	await settle();
	const pickerButtons = [...target.querySelectorAll<HTMLButtonElement>('[aria-label="적용할 덱 목록"] button')];
	const pagesChoice = pickerButtons.find((b) => b.querySelector('[data-deck-id="pages"]'));
	const longChoice = pickerButtons.find((b) => b.querySelector(`[data-deck-id="${longId}"]`));
	const uniqueChoice = pickerButtons.find((b) => b.textContent?.trim() === '고유한 덱 제목');
	expect(pagesChoice?.querySelector('[data-deck-id="pages"]')?.textContent).toBe('(pages)');
	const longIdEl = longChoice?.querySelector(`[data-deck-id="${longId}"]`);
	expect(longIdEl?.textContent).toBe(`(${longId})`);
	expect(longChoice?.classList.contains('whitespace-normal')).toBe(true);
	expect(longChoice?.classList.contains('flex-wrap')).toBe(true);
	expect(longChoice?.classList.contains('shrink-0')).toBe(false);
	expect(longChoice?.classList.contains('whitespace-nowrap')).toBe(false);
	expect(longIdEl?.classList.contains('wrap-anywhere')).toBe(true);
	expect(longIdEl?.classList.contains('shrink-0')).toBe(false);
	expect(uniqueChoice?.querySelector('[data-deck-id]')).toBeNull();
	expect(uniqueChoice?.classList.contains('flex-wrap')).toBe(false);

	// 일반 비교 화면 선택 옵션: 중복 덱은 긴 제목에도 안 가리게 ID가 앞에 오고, 고유 덱은 제목만 유지한다
	screen.look(`?deck=${longId}&stop=4&theme=night-field`);
	await settle();
	await settle();
	const deckOptions = [...(target.querySelector<HTMLSelectElement>('select[aria-label="비교할 덱"]')?.options ?? [])]
		.map((option) => ({ value: option.value, text: option.textContent }));
	expect(deckOptions.find((o) => o.value === 'pages')?.text).toBe(`pages · ${dupTitle}`);
	expect(deckOptions.find((o) => o.value === longId)?.text).toBe(`${longId} · ${dupTitle}`);
	expect(deckOptions.find((o) => o.value === 'unique-deck')?.text).toBe('고유한 덱 제목');

	// 비교 모드 요약과 적용 접근성 이름에 실제 ID가 줄바꿈 가능한 형태로 포함된다
	const compareIdEl = target.querySelector(`[data-target-summary="deck"] [data-target-deck-id="${longId}"]`);
	expect(compareIdEl?.textContent).toContain(longId);
	expect(compareIdEl?.className).toContain('wrap-anywhere');
	expect(compareIdEl?.className).not.toContain('shrink-0');
	const compareApply = target.querySelector<HTMLButtonElement>('[data-use="night-field"]');
	expect(compareApply?.getAttribute('aria-label')).toContain(longId);
	expect(compareApply?.getAttribute('aria-label')).toContain('슬라이드 9장 전체');

	// 확대 모드 요약과 적용 접근성 이름에도 실제 ID가 줄바꿈 가능한 형태로 포함된다
	screen.look(`?deck=${longId}&stop=4&theme=night-field&large=1`);
	await settle();
	const enlargedIdEl = target.querySelector(`[data-target-summary="deck"] [data-target-deck-id="${longId}"]`);
	expect(enlargedIdEl?.textContent).toContain(longId);
	expect(enlargedIdEl?.className).toContain('wrap-anywhere');
	expect(enlargedIdEl?.className).not.toContain('shrink-0');
	const enlargedApply = target.querySelector<HTMLButtonElement>('[data-use="night-field"]');
	expect(enlargedApply?.getAttribute('aria-label')).toContain(longId);
	expect(enlargedApply?.getAttribute('aria-label')).toContain('슬라이드 9장 전체');

	// 고유 제목 덱을 고르면 기존 표시를 유지해 ID를 덧붙이지 않는다
	screen.look('?deck=unique-deck&stop=0&theme=night-field&large=1');
	await settle();
	await settle();
	expect(target.querySelector('[data-target-deck-id]')).toBeNull();
	expect(target.querySelector<HTMLButtonElement>('[data-use="night-field"]')?.getAttribute('aria-label')).not.toContain('unique-deck');
	await close();
});

it('확대 화면에서 테마 찾기를 누르면 고정 도구줄 바로 아래 고정 검색 줄에 초점과 결과를 보인다', async () => {
	const screen = await mountScreen({ query: '?deck=pages&stop=4&theme=night-field&large=1' });
	const { target, close } = screen;
	document.body.append(target);
	try {
		const toolbar = target.querySelector<HTMLElement>('[data-slot="toolbar"]');
		const findToggle = target.querySelector<HTMLButtonElement>('button[aria-label="테마 찾기"]');
		findToggle?.click();
		await settle();

		// 검색 줄은 본문 안이 아니라 고정 도구줄 바로 다음 형제로 붙어 스크롤 후에도 뷰포트에 남는다
		const findBar = target.querySelector<HTMLElement>('[data-theme-find]');
		expect(findBar).not.toBeNull();
		expect(findBar?.previousElementSibling).toBe(toolbar);
		expect(findBar?.className).toContain('sticky');
		expect(findBar?.className).toContain('md:top-[calc(var(--spacing-bar)+var(--toolbar-height))]');
		const input = findBar?.querySelector<HTMLInputElement>('input[aria-label="테마 검색"]');
		expect(document.activeElement).toBe(input);

		// 검색 결과도 같은 고정 검색 줄 안에 표시되고, 결과를 고르면 검색을 닫고 테마 찾기 단추로 초점을 돌린다
		if (input) {
			input.value = '종이';
			input.dispatchEvent(new Event('input', { bubbles: true }));
			await settle();
			const results = findBar?.querySelector('[aria-label="테마 검색 결과"]');
			expect(results?.textContent).toContain('종이 색인');
			const matchBtn = [...(results?.querySelectorAll<HTMLButtonElement>('button') ?? [])]
				.find((btn) => btn.textContent?.trim() === '종이 색인');
			matchBtn?.click();
			await settle();
			expect(target.querySelector('[data-theme-find]')).toBeNull();
			expect(document.activeElement).toBe(findToggle);
		}
	} finally {
		target.remove();
		await close();
	}
});

it('슬라이드 11에 장면 셋이 있을 때 11을 반복 입력하면 시작 위치 기준으로 순환하고 포커스 이동·단일 숫자 반복을 유지한다', async () => {
	const counts12 = [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 3, 1];
	const screen = await mountScreen({
		query: '?deck=pages&stop=10&theme=night-field',
		stops: 14,
		slideStops: counts12
	});
	const { target, close, moves } = screen;
	document.body.append(target);
	try {
		const stopSelect = target.querySelector<HTMLSelectElement>('select[aria-label="장면 선택"]');
		expect(stopSelect).not.toBeNull();
		if (!stopSelect) return;
		stopSelect.focus();
		expect(stopSelect.value).toBe('10');

		// 11 입력 3회: 10(1/3) -> 11(2/3) -> 12(3/3) -> 10(1/3) 순환
		for (const expected of ['11', '12', '10']) {
			stopSelect.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true, cancelable: true }));
			await settle();
			stopSelect.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true, cancelable: true }));
			await settle();
			expect(new URLSearchParams(moves.at(-1)).get('stop')).toBe(expected);
			expect(stopSelect.value).toBe(expected);
			expect(document.activeElement).toBe(stopSelect);
		}

		// 첫 '1' 뒤 포커스가 떠나면(blur) 입력 묶음이 초기화되어 다음 '1'은 11이 아니라 슬라이드 1로 간다
		stopSelect.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true, cancelable: true }));
		await settle();
		stopSelect.dispatchEvent(new FocusEvent('blur'));
		stopSelect.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true, cancelable: true }));
		await settle();
		expect(new URLSearchParams(moves.at(-1)).get('stop')).toBe('0');

		// Tab 키는 preventDefault 하지 않아 포커스 이동과 접근성을 유지한다
		const tabEvent = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
		stopSelect.dispatchEvent(tabEvent);
		expect(tabEvent.defaultPrevented).toBe(false);
	} finally {
		target.remove();
		await close();
	}
});

it('사용하지 않는 테마는 목록과 확대 화면에서 까닭과 함께 막고, 그 테마로 되돌리는 것은 막지 않는다', async () => {
	const row = (id: string, name: string, status: string) => ({ ...legacyTheme(id), name, status });
	const mounted: Awaited<ReturnType<typeof mountScreen>>[] = [];
	const screen = await mountScreen({
		query: '?deck=pages&theme=night-field',
		onThemes: () => Response.json({
			themes: [row('night-field', '밤의 시야', 'retired'), row('paper-register', '종이 색인', 'candidate'), row('default', 'default', 'retired')],
			reasons: { v: 1, like: [], dislike: [] }, issues: [], decks: [{ id: 'pages', theme: mounted[0]?.getTheme() ?? 'default' }], writable: true, held: false
		}, { headers: { 'X-Hub-Event-Revision': 'current' } })
	});
	mounted.push(screen);
	const { target, close, look, puts } = screen;
	const button = () => target.querySelector<HTMLButtonElement>('button[data-use="night-field"]');
	const refused = () => {
		expect(button()?.disabled).toBe(true);
		const reason = target.querySelector('[data-apply-refused]');
		expect(reason?.textContent).toContain('이 테마를 골라 평가에서 상태를 바꾸세요');
		expect(button()?.getAttribute('aria-describedby')).toBe(reason?.id);
	};
	refused();
	expect(target.querySelector('select[aria-label="테마 선택"]')?.textContent).toContain('밤의 시야 · 사용 안 함');
	look('?deck=pages&theme=night-field&large=1');
	await settle();
	refused();

	look('?deck=pages&theme=paper-register');
	await settle();
	target.querySelector<HTMLButtonElement>('button[data-use="paper-register"]')?.click();
	await settle();
	await settle();
	showResult.mock.lastCall?.[1]?.action?.run();
	await settle();
	await settle();
	expect(puts.map(({ theme }) => theme)).toEqual(['paper-register', 'default']);
	await close();
});

it('보는 동안 사용 안 함으로 바뀐 테마는 새로 찾은 목록에서 맨 뒤에 온다', async () => {
	let retired = false;
	const { target, events, close } = await mountScreen({
		query: '?deck=pages&theme=paper-register',
		onThemes: () => Response.json({
			themes: [
				{ ...legacyTheme('default'), name: 'default' },
				{ ...legacyTheme('paper-register'), name: '종이 색인', status: 'candidate' },
				{ ...legacyTheme('night-field'), name: '밤의 시야', status: retired ? 'retired' : 'candidate' }
			],
			reasons: { v: 1, like: [], dislike: [] }, issues: [], decks: [{ id: 'pages', theme: 'default' }], writable: true, held: false
		}, { headers: { 'X-Hub-Event-Revision': 'current' } })
	});
	const input = target.querySelector<HTMLInputElement>('input[aria-label="테마 검색"]');
	if (!input) throw new Error('검색 칸이 없다');
	const found = async () => {
		input.value = '-';
		input.dispatchEvent(new Event('input', { bubbles: true }));
		await settle();
		return [...target.querySelectorAll('[aria-label="테마 검색 결과"] button')].map((button) => button.textContent?.trim() ?? '')
			.filter((name) => name !== '검색 지우기');
	};
	const before = await found();
	expect(before[0]).toContain('밤의 시야');
	retired = true;
	events.dispatchEvent(new MessageEvent('library', { lastEventId: 'second' }));
	await vi.waitFor(() => expect(target.querySelector('select[aria-label="테마 선택"]')?.textContent).toContain('밤의 시야 · 사용 안 함'));
	const after = await found();
	expect(after).toHaveLength(before.length);
	expect(after.at(-1)).toContain('밤의 시야');
	await close();
});

it.each(['missing', 'changed'])('실험에서 넘어온 후보가 사라지거나 같은 ID의 다른 판이면 대신 보이는 테마도 적용하지 않는다 · %s', async (state) => {
	const screen = await mountScreen({
		query: '?deck=pages&theme=night-field&large=1&candidate=' + 'a'.repeat(64),
		onThemes: () => Response.json({
			themes: [legacyTheme('default'), legacyTheme('paper-register'), ...(state === 'missing' ? [] : [legacyTheme('night-field')])],
			folderTags: state === 'missing' ? [] : [{ id: 'night-field', tag: TAG }],
			reasons: { v: 1, like: [], dislike: [] }, issues: [], decks: [{ id: 'pages', theme: 'default' }], writable: true
		})
	});
	await vi.waitFor(() => expect(screen.target.querySelector('[data-apply-blocked]')?.textContent).toContain('실험에서 확인한 후보'));
	const use = screen.target.querySelector<HTMLButtonElement>('[data-use]');
	expect(use?.disabled).toBe(true);
	use?.click();
	expect(screen.puts).toEqual([]);
	expect(screen.moves).toEqual([]);
	await screen.close();
});

it('라이브에서 달라진 후보를 같은 이름으로 다시 고르면 지금 판을 쓸 수 있다', async () => {
	const screen = await mountScreen({
		query: '?deck=pages&theme=night-field&candidate=' + 'a'.repeat(64),
		onThemes: () => Response.json({
			themes: [legacyTheme('default'), { ...legacyTheme('night-field'), status: 'adopted' }],
			folderTags: [{ id: 'night-field', tag: TAG }],
			reasons: { v: 1, like: [], dislike: [] }, issues: [], decks: [{ id: 'pages', theme: 'default' }], writable: true
		})
	});
	const use = screen.target.querySelector<HTMLButtonElement>('[data-use="night-field"]');
	expect(use?.disabled).toBe(true);
	screen.target.querySelector<HTMLButtonElement>('[data-choose="night-field"]')?.click();
	await settle();
	expect(new URLSearchParams(screen.moves.at(-1)).has('candidate')).toBe(false);
	expect(use?.disabled).toBe(false);
	await screen.close();
});

it('실험에서 채택한 테마도 라이브에 없으면 반영을 안내한다', async () => {
	let first = true;
	const screen = await mountScreen({
		query: '?deck=pages&theme=night-field', workspace: 'trial',
		onThemes: () => {
			const experiment = first;
			first = false;
			return Response.json({
				themes: [legacyTheme('default'), ...(experiment ? [{ ...legacyTheme('night-field'), status: 'adopted' }] : [])],
				folderTags: experiment ? [{ id: 'night-field', tag: TAG }] : [],
				reasons: { v: 1, like: [], dislike: [] }, issues: [], decks: [{ id: 'pages', theme: 'default' }], writable: true
			});
		}
	});
	expect(screen.target.querySelector('[data-availability]')?.textContent).toContain('실험 반영 검토');
	await screen.close();
});

it('다른 탭이 바꾼 테마를 읽으면 앞의 결과와 되돌리기 알림을 걷는다', async () => {
	let other = false;
	const screen = await mountScreen({
		query: '?deck=pages&theme=night-field',
		onThemes: () => other ? Response.json({
			themes: [legacyTheme('default'), legacyTheme('night-field'), legacyTheme('paper-register')],
			reasons: { v: 1, like: [], dislike: [] }, issues: [], decks: [{ id: 'pages', theme: 'paper-register' }], writable: true
		}) : undefined
	});
	screen.target.querySelector<HTMLButtonElement>('[data-use="night-field"]')?.click();
	await vi.waitFor(() => expect(screen.target.querySelector('[data-theme-undo]')).not.toBeNull());
	hideResult.mockClear();
	other = true;
	screen.events.dispatchEvent(new MessageEvent('decks', { lastEventId: 'next' }));
	await vi.waitFor(() => expect(screen.target.querySelector('[data-using="paper-register"]')).not.toBeNull());
	expect(screen.target.querySelector('[data-theme-application] [role=status]')).toBeNull();
	expect(screen.target.querySelector('[data-theme-undo]')).toBeNull();
	expect(hideResult).toHaveBeenCalledWith('deck-theme:/api/decks/pages');
	await screen.close();
});

it('편집기에 다녀오면 같은 덱에서 고른 테마와 보기, 거르기를 되찾고 편집기에서 보던 장면을 연다', async () => {
	const first = await mountScreen({ query: '?deck=pages&theme=night-field&other=paper-register&view=detail&status=candidate&stop=1' });
	await first.close();
	const back = await mountScreen({ query: '?deck=pages&segment=life&beat=2&stop=4' });
	expect(Object.fromEntries(new URLSearchParams(back.moves[0]))).toEqual({
		deck: 'pages', segment: 'life', beat: '2', stop: '4', theme: 'night-field', other: 'paper-register', view: 'detail', status: 'candidate'
	});
	await settle();
	expect(back.target.querySelector('[data-detail="night-field"]')).not.toBeNull();
	await back.close();
});

it.each([
	['다른 덱', { query: '?deck=other&segment=a&beat=0&stop=0' }],
	['다른 공간', { query: '?deck=pages&segment=life&beat=0&stop=0', workspace: 'trial' }],
	['테마를 적은 주소', { query: '?deck=pages&segment=life&beat=0&stop=0&theme=paper-register' }],
	['편집기에서 오지 않은 주소', { query: '?deck=pages' }]
])('앞에서 고른 테마를 %s에 옮기지 않는다', async (_, next) => {
	await (await mountScreen({ query: '?deck=pages&theme=night-field&view=detail' })).close();
	const screen = await mountScreen({ ...next, extraDecks: [{ id: 'other', title: '다른 덱' }] });
	expect(screen.moves.filter((search) => search.includes('night-field'))).toEqual([]);
	await screen.close();
});

it('크게 보기에서도 적용하기 전에 덱 전체를 비교할 수 있고, 지금 쓰는 테마와 견본에는 두지 않는다', async () => {
	const screen = await mountScreen({ query: '?deck=pages&theme=night-field&large=1' });
	const compare = () => screen.target.querySelector('[data-diff-start]');
	expect(compare()?.textContent?.trim()).toBe('덱 전체 비교');
	screen.look('?deck=pages&theme=default&large=1');
	await settle();
	expect(compare()).toBeNull();
	screen.look('?theme=night-field&large=1');
	await settle();
	expect(compare()).toBeNull();
	await screen.close();
});

it('크게 보기에서 검사를 켜지 않아도 초안을 열 단추가 하나 있다', async () => {
	const screen = await mountScreen({ query: '?deck=pages&theme=night-field&large=1' });
	for (const query of ['?deck=pages&theme=night-field&large=1', '?theme=night-field&large=1', '?theme=night-field&large=1&inspect=1']) {
		screen.look(query);
		await settle();
		expect(screen.target.querySelectorAll('#edit-theme'), query).toHaveLength(1);
	}
	await screen.close();
});

it('편집기에서 오지 않았어도 덱 편집 열기는 덱 설정을 편다', async () => {
	const screen = await mountScreen({ query: '?deck=pages&theme=night-field' });
	expect(screen.target.querySelector('[data-target-summary="deck"] a')?.getAttribute('href')).toBe('/decks/pages/edit?panel=deck');
	await screen.close();
});

it('실험에서 라이브로 옮겨도 보기와 거르기를 가져간다', async () => {
	const screen = await mountScreen({
		query: '?deck=pages&theme=night-field&view=detail&language=ko&status=candidate&segment=life&beat=2&stop=4', workspace: 'trial',
		onThemes: () => Response.json({
			themes: [legacyTheme('default'), { ...legacyTheme('night-field'), status: 'candidate', languages: ['ko'] }],
			folderTags: [{ id: 'night-field', tag: TAG }],
			reasons: { v: 1, like: [], dislike: [] }, issues: [], decks: [{ id: 'pages', theme: 'default' }], writable: true
		})
	});
	const href = await vi.waitFor(() => {
		const link = screen.target.querySelector('[data-availability] a');
		expect(link).not.toBeNull();
		return link?.getAttribute('href') ?? '';
	});
	expect(Object.fromEntries(new URLSearchParams(href.split('?')[1]))).toEqual({
		theme: 'night-field', candidate: '0'.repeat(64), deck: 'pages', stop: '4', large: '1', view: 'detail', language: 'ko', status: 'candidate'
	});
	await screen.close();
});
