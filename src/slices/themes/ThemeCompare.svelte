<script lang="ts" generics="Book extends Directory">
	import { resolve } from '$app/paths';
	import { onMount, tick, untrack, type Snippet } from 'svelte';
	import { SvelteMap, SvelteURLSearchParams } from 'svelte/reactivity';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import LoadFailure from '$hub-ui/parts/LoadFailure.svelte';
	import ToggleButton from '$hub-ui/parts/ToggleButton.svelte';
	import AtSign from '@lucide/svelte/icons/at-sign';
	import type { ThemeMeta } from './theme.wire.ts';
	import { DeckId } from './theme.values.ts';
	import { built, readDecks, type DeckSummary, type Positions } from './comparison.wire.ts';
	import { applyRefusal, catalogOf, comparison, filterOf, loadStops, problems, readJson, shelved, statuses } from './comparison.client.ts';
	import { comparisonSession, type Directory, type PageProps } from './comparison.svelte.ts';
	import { SPECIMEN_LANGUAGES, SPECIMEN_LAYOUTS, specimenLanguage } from './specimen-layouts.values.ts';
	import { themeSpecs } from './theme-spec.svelte.ts';
	import SpecimenInsert from './SpecimenInsert.svelte';
	import SpecimenOptions from './SpecimenOptions.svelte';
	import { candidateForm, type CandidateForm } from './theme-candidate.svelte.ts';
	import ThemeDraft from './ThemeDraft.svelte';
	import { fields, previewValues, inputValue, type Draft, type DraftName } from './theme-draft.client.ts';
	import ThemeDiff from './ThemeDiff.svelte';
	import { themeDiff } from './theme-diff.svelte.ts';
	import ThemeGallery from './ThemeGallery.svelte';
	import LayoutFacts from './LayoutFacts.svelte';
	import ThemeSpec from './ThemeSpec.svelte';
	import { deckThemes } from './deck-theme.svelte.ts';
	import { deckLanguageName, languageRefusal, languageWarning, themeFit, unfitReason, usableThemes, type DeckLanguage } from './theme-language.wire.ts';
	import ThemeFilter from './ThemeFilter.svelte';
	import { columnLabel, duplicateDeckIds, fullPositionLabel, slidePlaces } from './positions.client.ts';
	import { clearUnsaved, unsavedState, warnUnsaved } from './unsaved.svelte.ts';
	import ThemeRow from './ThemeRow.svelte';
	import ThemeToolbar from './ThemeToolbar.svelte';
	import ThemeStage from './ThemeStage.svelte';
	import ThemeInspectOverlay from './ThemeInspectOverlay.svelte';
	import ThemeInspectPanel from './ThemeInspectPanel.svelte';
	import { themeInspection } from './theme-inspect.svelte.ts';
	import ThemeSearch from './ThemeSearch.svelte';
	import ThemeAvailability from './ThemeAvailability.svelte';
	import ThemeTargetBar from './ThemeTargetBar.svelte';
	import ThemeUse from './ThemeUse.svelte';
	import { removeTheme } from './theme-removal.svelte.ts';
	import { layoutOf, rememberThemeView, returningThemeView } from './theme-view.client.ts';
	import ThemeReview from './ThemeReview.svelte';
	import Reinterpretation from './Reinterpretation.svelte';

	let {
		eventsUrl, move, query, generation, pending, refresh, openEditor, keepDrafts, openEvents, watchPicture, format, readDirectory, requests, Sources, manage, workspace = null
	}: PageProps<Book> & { workspace?: string | null } = $props();
	const prefix = $derived(eventsUrl.slice(0, eventsUrl.lastIndexOf('/')));
	const api = $derived('/api' + prefix + '/themes');
	const session = untrack(() => comparisonSession(api, openEditor));
	const drafts = new SvelteMap<string, Draft & { candidate: CandidateForm }>();
	untrack(() => keepDrafts)({
		get held() { return session.held; },
		get drafting() { return session.drafting || [...drafts.values()].some(({ input, candidate }) => !candidate.form.saved && Object.keys(input).length); },
		refresh: session.refresh
	});
	const catalog = $derived(session.catalog);
	const params = $derived(new SvelteURLSearchParams(query));
	const deck = $derived(DeckId.parse(params.get('deck') ?? '')?.text ?? '');
	const back = $derived.by(() => {
		const segment = params.get('segment');
		// 덱의 언어와 ‘이 덱으로 테마 비교’가 덱 설정에 있다.
		const query = new SvelteURLSearchParams({ panel: 'deck' });
		if (segment) {
			query.set('segment', segment);
			query.set('beat', params.get('beat') ?? '0');
		}
		return '?' + query;
	});
	// 편집기에 다녀온 사람에게 고른 테마와 거르기를 다시 고르게 하지 않는다.
	const returning = untrack(() => returningThemeView(workspace, deck, query));
	$effect(() => { if (deck) rememberThemeView(workspace, deck, query); });
	const editHref = $derived(deck ? (workspace === null
		? resolve('/(hub)/(live)/decks/[id]/edit', { id: deck }) + back
		: resolve('/(hub)/w/[name]/decks/[id]/edit', { name: workspace, id: deck }) + back) : '');
	const base = $derived(prefix + (deck ? '/decks/' + encodeURIComponent(deck) : '/themes/specimen'));
	/** 견본의 화면 높이와, 모든 테마에 똑같이 쓰라고 고른 말. 내용 덱에는 걸지 않는다 */
	const height = $derived(!deck && params.get('height') === '800' ? 800 : 720);
	const lang = $derived(deck ? undefined : SPECIMEN_LANGUAGES.find((language) => language === params.get('lang')));
	const stopsUrl = $derived(base + '/stops' + (height === 800 ? '?height=800' : ''));
	const pair = $derived(params.get('view') === 'pair');
	const detail = $derived(params.get('view') === 'detail');
	/** 상세에서 견본 대신 글꼴·색·레이아웃의 값을 본다 */
	const specShown = $derived(detail && params.get('spec') === '1');
	const large = $derived(params.get('large') === '1');
	/** 크게 보며 여백과 글꼴을 재는지 */
	const inspecting = $derived(large && params.get('inspect') === '1');
	/** 크게 볼 때는 덱 전체 글자 설정까지 둔, 적용한 뒤의 모습이 기본이다. 견본과 비교 목록에는 없는 구분이다 */
	const applying = $derived(large && !!deck && params.get('basis') !== 'theme');
	const inspection = themeInspection();
	let directory = $state.raw<Book | null>(null);
	let decks = $state.raw<DeckSummary[]>([]);
	let loaded = $state.raw<{ url: string; info: Positions }>();
	const info = $derived(loaded?.url === stopsUrl ? loaded.info : undefined);
	let previous = '';
	let failure = $state('');
	let stopsConfirmed = $state.raw<{ url: string; reload: number }>();
	let stopsLoading = $state(false);
	let connection = $state<'waiting' | 'ready' | 'lost'>('waiting');
	let reconnectEvents: (() => void) | undefined;
	let deckError = $state(false);
	let sourceError = $state(false);
	let revision = $state(0);
	let reload = $state(0);
	let checkPending = false;
	let width = $state(0);
	let toolbarHeight = $state(0);
	let toolbarElement = $state<HTMLElement | null>(null);
	let findBar = $state<HTMLElement | null>(null);
	const applyBlockId = $props.id();
	let copied = $state('');
	let opener = '';
	let latest = $state<string>();
	let modal = $state(false);
	let pointing = $state(false);
	/** 판정 칸을 폈는지. 요청의 주소로 열면 그 요청이 보이게 편다 */
	let judging = $state(false);
	$effect.pre(() => { if (params.has('request')) judging = true; });
	const source = $derived({ id: generation?.id ?? null, scenes: generation?.scenes ?? [], prefix, revision });
	const retiredNow = $derived(new Set(catalog?.themes.filter(({ status }) => status === 'retired').map(({ id }) => id)));
	/** 화면을 연 때 사용하지 않던 테마 */
	let retired = $state.raw<ReadonlySet<string>>();
	$effect.pre(() => { if (catalog && !retired) retired = retiredNow; });
	/** 화면을 연 때 두 언어를 모두 지원하던 테마. 혼합 덱에서는 먼저 놓는다 */
	let bilingual = $state.raw<ReadonlySet<string>>();
	$effect.pre(() => {
		if (catalog && !bilingual) bilingual = new Set(catalog.themes.filter(({ languages }) => themeFit('mixed', languages) === 'fits').map(({ id }) => id));
	});
	const link = $derived(deck ? catalog?.decks.find((item) => item.id === deck) : undefined);
	const deckLanguage = $derived(link?.language);
	const themes = $derived(shelved(catalog?.themes.toReversed() ?? [], retired ?? new Set(), deckLanguage === 'mixed' ? bilingual : undefined));
	let automatic = $state.raw<{ set: string | null; id: string }>();
	/** 비교하는 덱이 지금 쓰는 테마의 id. 견본 덱을 보면 없다 */
	const using = $derived(link?.theme);
	const languageText = $derived(link && themes.length > 1 ? '덱의 언어 · ' + deckLanguageName(deckLanguage) +
		(deckLanguage ? '. ' + usableThemes(deckLanguage, themes) : '. 편집 화면의 덱 설정에서 정할 수 있습니다.') : '');
	const deckUrl = $derived('/api' + prefix + '/decks/' + encodeURIComponent(deck));
	/** 덱마다 이 화면에서 처음 본 때 쓰던 테마. 화면을 떠날 때까지 그 줄을 맨 위에 둔다 */
	const leads = new SvelteMap<string, string>();
	$effect.pre(() => { if (using && !leads.has(deck)) leads.set(deck, using); });
	const nameOf = (id: string) => themes.find((theme) => theme.id === id)?.name ?? id;
	const title = $derived(deck ? (info?.title || decks.find((item) => item.id === deck)?.title || deck) : (info?.title || ''));
	const duplicateDecks = $derived(duplicateDeckIds(decks, deck ? { id: deck, title } : null));
	const showDeckId = $derived(!!deck && (deckError || !decks.some((item) => item.id === deck) || duplicateDecks.has(deck)));
	const deckToastTitle = $derived(showDeckId && title !== deck ? `${title} (${deck})` : title);
	const selection = $derived(comparison(themes, params, automatic?.set === params.get('set') ? automatic.id : undefined, using, leads.get(deck)));
	const { selected, other, rows } = $derived(selection);
	let search = $state('');
	let finding = $state(false);
	let searchInput = $state<HTMLInputElement | null>(null);
	let findButton = $state<HTMLElement | null>(null);
	$effect.pre(() => { if (!large) finding = false; });
	const words = $derived(search.normalize().toLowerCase().trim().split(/\s+/).filter(Boolean));
	// 새로 찾은 목록에는 지킬 자리가 없으므로 지금의 상태로 나눈다
	const matches = $derived(words.length ? shelved(themes, retiredNow).filter((theme) => {
		const text = [theme.name, theme.id, theme.set, directory?.sets.find((set) => set.id === theme.set)?.name].join(' ').normalize().toLowerCase();
		return words.every((word) => text.includes(word));
	}) : []);
	async function findTheme(id: string) {
		const returnFocus = large;
		search = '';
		finding = false;
		await choose(id, selection.choices.some((theme) => theme.id === id) ? {} : { set: null, language: null, status: null });
		if (returnFocus) {
			await tick();
			findButton?.focus({ preventScroll: true });
		}
	}
	async function toggleFind() {
		finding = !finding;
		if (!finding) {
			search = '';
			await tick();
			findButton?.focus({ preventScroll: true });
			return;
		}
		await tick();
		if (findBar) {
			const toolbarPos = toolbarElement ? getComputedStyle(toolbarElement).position : '';
			const minTop = toolbarPos === 'sticky' && toolbarElement ? toolbarElement.getBoundingClientRect().bottom : 0;
			const rect = findBar.getBoundingClientRect();
			if (rect.top < minTop - 1 || rect.bottom > window.innerHeight) {
				findBar.scrollIntoView?.({ block: 'nearest' });
			}
		}
		searchInput?.focus({ preventScroll: true });
	}
	const selectedId = $derived(selected?.id);
	const editor = $derived(selectedId ? session.editor(selectedId) : undefined);
	const tagOf = (theme: string | undefined) => catalog?.folderTags?.find(({ id }) => id === theme)?.tag;
	const folderTag = $derived(tagOf(selectedId));
	const candidate = $derived(!workspace && params.get('candidate'));
	const mismatch = $derived(candidate && (selectedId !== params.get('theme') || folderTag?.slice(1, -1) !== candidate));
	let removing = $state(false);
	async function remove() {
		if (!selected || !folderTag || removing || !session.writable(selected.id) || editor?.draft) return;
		removing = true;
		try {
			await removeTheme(api, workspace, selected, folderTag, session.refresh);
		} finally {
			removing = false;
		}
	}
	const usersOf = (id: string) => (catalog?.decks ?? []).filter(({ theme }) => theme === id)
		.map((link) => decks.find((d) => d.id === link.id)?.title || link.id);
	const used = $derived(selectedId ? usersOf(selectedId) : []);
	const total = $derived(info?.stops ?? 0);
	const places = $derived(slidePlaces(info?.slideStops, total, deck ? undefined : SPECIMEN_LAYOUTS.map(({ name }) => name)));
	const slideCount = $derived(
		places?.[0]?.totalSlides ?? (deck ? (decks.find((item) => item.id === deck)?.segmentCount ?? null) : null)
	);
	const ratio = $derived(info ? info.canvas.w + '/' + info.canvas.h : '16/9');
	const canvas = $derived(info?.canvas ?? { w: 1280, h: height });
	const stop = $derived(Math.max(0, Math.min(total - 1, Math.floor(Number(params.get('stop'))) || 0)));
	const currentPlace = $derived(places?.[stop] ?? null);
	const count = $derived(Math.min(total, pair ? 1 : width < 560 ? 2 : width < 800 ? 3 : width < 1000 ? 4 : 5));
	const start = $derived(count ? Math.min(total - count, Math.floor(stop / count) * count) : 0);
	const abreast = $derived(pair && width >= 640 && rows.length > 1);
	/** 판정 칸이 한 줄에 들지 않아 높아지는 폭에서는 창 아래에 붙이지 않고 고른 테마의 줄 바로 아래에 편다. */
	const narrow = $derived(width > 0 && width <= 816);
	let dock = $state(0);
	const visible = $derived(Array.from({ length: count }, (_, i) => start + i));
	const visiblePlaces = $derived(visible.map((index) => ({ index, place: places?.[index] ?? null })));
	const caption = (i: number) => fullPositionLabel(places?.[i] ?? null, i, total);
	const languageOf = (theme: ThemeMeta) => lang ?? specimenLanguage(theme);
	const url = (theme: ThemeMeta, path: string) => base + '/' + path + '?' + new SvelteURLSearchParams({
		theme: theme.id, generation: info?.generation ?? '', comparison: info?.input ?? '',
		...(!deck && languageOf(theme) === 'en' && { lang: 'en' }), ...(height === 800 && { height: '800' })
	});
	const enlargedUrl = (theme: ThemeMeta) => url(theme, 'capture') + (applying ? '&applied=1' : '');
	const styleOf = (theme: ThemeMeta) => generation?.themeStyles[theme.id];
	const draft = $derived(large && selectedId ? drafts.get(selectedId) : undefined);
	const wantedSpecs = $derived.by(() => {
		if (!large && pair) return rows;
		return selected && (large ? draft : specShown) ? [selected] : [];
	});
	const specs = themeSpecs(() => wantedSpecs.map((theme) => ({ id: theme.id, css: styleOf(theme), canvas })));
	const css = $derived(selected && styleOf(selected));
	const reading = $derived(specs.of(css));
	// 세대 번호는 다른 테마를, 폴더 태그는 판정만 고쳐도 바뀐다. 이 테마의 CSS 해시만 견준다.
	const sourceTag = $derived(css?.split('/').at(-1) ?? '');
	const changed = $derived(!!draft && draft.source !== sourceTag);
	const lostDrafts = $derived([...drafts].filter(([id, item]) =>
		Object.keys(item.input).length && !themes.some((theme) => theme.id === id)));
	const original = $derived(reading.spec ?? draft?.original);
	const preview = $derived(draft && reading.spec && previewValues(draft.input, reading.spec, canvas));
	const picture = $derived(selected ? enlargedUrl(selected) + '#' + stop + JSON.stringify(preview?.values ?? {}) : '');
	let previewHeight = $state(0);
	let shown = $state('');
	let fontMissing = $state(false);
	const previewReady = $derived(!!preview && shown === picture && !fontMissing && !!info && generation?.id === info.generation &&
		!!catalog?.writable && !session.problem && !pending && !Object.keys(preview.errors).length && !!Object.keys(preview.values).length);

	function acceptSource() {
		if (!draft || !selectedId) return;
		draft.candidate.form.problem = '';
		draft.candidate.form.tag = folderTag ?? null;
		drafts.set(selectedId, { ...draft, source: sourceTag });
	}
	async function saveCandidate() {
		if (!draft || !info || (!previewReady && !draft.candidate.form.retry)) return;
		const input = Object.fromEntries(Object.entries(draft.input).filter(([key]) => Object.hasOwn(preview?.values ?? {}, key)));
		await draft.candidate.submit(input, info.generation, canvas.h);
		if (!left) {
			await session.refresh();
			void refresh();
		}
	}
	async function openCandidate(id: string) {
		if (!selectedId || !draft || draft.candidate.form.saved !== id) return;
		drafts.delete(selectedId);
		await choose(id, selection.choices.some((theme) => theme.id === id) ? {} : { set: null, language: null, status: null });
		await tick();
		document.getElementById('close-stage')?.focus();
	}

	async function startDraft(theme: ThemeMeta) {
		if (!drafts.has(theme.id)) drafts.set(theme.id, { source: sourceTag, input: {}, candidate: candidateForm(api, theme.id, folderTag ?? null) });
		if (!large) await show(theme, stop, 'edit-theme');
		await tick();
		document.querySelector<HTMLElement>('[data-theme-draft] button')?.focus({ preventScroll: true });
	}
	function changeDraft(name: DraftName, text?: string) {
		if (!draft || !selectedId || !original) return;
		draft.candidate.edited();
		const input = { ...draft.input };
		if (text === undefined || (reading.spec && text === inputValue(reading.spec, name))) delete input[name];
		else input[name] = text;
		drafts.set(selectedId, { ...draft, original, input });
	}
	async function cancelDraft() {
		if (selectedId) drafts.delete(selectedId);
		await tick();
		(document.getElementById('edit-theme') ?? document.getElementById('close-stage'))?.focus({ preventScroll: true });
	}
	const unread = $derived([
		session.problem,
		failure,
		deck && connection === 'lost' && '변경 알림 연결이 끊겨 최신 덱을 확인할 수 없습니다.',
		sourceError && '출처를 불러오지 못했습니다.',
		deckError && '덱 목록을 불러오지 못했습니다.'
	].filter(Boolean).join(' '));
	const stopsSynced = $derived(!!info && !failure && stopsConfirmed?.url === stopsUrl && stopsConfirmed.reload === reload);
	const diff = themeDiff(() => info && deck && using && selected && using !== selected.id
		? { base, deckUrl, info, using, candidate: selected.id } : undefined, () => reload);
	const applyBlockedReason = $derived.by(() => {
		if (!deck || !catalog?.deckWritable) return '';
		if (mismatch) return '실험에서 확인한 후보가 라이브에 없거나 바뀌었습니다. 테마를 다시 골라 주세요.';
		if (diff.blocked) return '지난 비교 결과를 닫거나 다시 비교한 뒤 적용해 주세요.';
		if (stopsLoading || session.refreshing || connection === 'waiting') return '최신 덱 정보를 확인하는 중입니다.';
		if (session.problem) return '테마 목록을 다시 불러오기 전까지 적용할 수 없습니다.';
		if (failure) return loaded?.url === stopsUrl
			? '최신 덱 정보를 확인하지 못해 적용할 수 없습니다. 다시 불러온 뒤 적용해 주세요.'
			: '덱 정보를 확인할 수 없어 적용할 수 없습니다.';
		if (connection === 'lost') return '변경 알림 연결이 복구된 뒤 적용할 수 있습니다.';
		if (!stopsSynced) return '최신 덱 정보를 확인하는 중입니다.';
		if (slideCount === null) return '슬라이드 수를 확인하지 못했습니다. 덱 정보를 다시 불러와 주세요.';
		return '';
	});
	const errors = $derived(problems(generation?.themeErrors, catalog?.issues));
	/** 전체 비교를 켠 동안에는 견준 테마만 적용한다 */
	const unselected = (themeId: string) =>
		diff.status && themeId !== selectedId && themeId !== using ? '이 테마를 먼저 선택해 주세요.' : '';
	const refusalOf = (themeId: string, language: DeckLanguage | undefined): string => {
		const theme = themes.find(({ id }) => id === themeId);
		return unselected(themeId) || (theme ? applyRefusal(theme) || languageRefusal(language, theme, themes) : '');
	};
	/** 쓸 수 있는 테마는 위의 덱 정보에 한 번 적으므로 줄마다 까닭만 적는다 */
	const shortRefusal = (theme: ThemeMeta) => unselected(theme.id) || applyRefusal(theme) || unfitReason(deckLanguage, theme);
	const keeps = $derived(filterOf(params));
	const noMatch = $derived(!themes.some((theme) => keeps(theme) && (!params.get('set') || theme.set === params.get('set'))));
	/** 새 조건에 맞지 않는 테마를 고른 채로 두지 않는다 */
	function filter(patch: { language?: string; status?: string }) {
		const next = new SvelteURLSearchParams(query);
		for (const [key, value] of Object.entries(patch)) next.set(key, value);
		void update({ ...patch, ...(selected && !filterOf(next)(selected) && { theme: null, other: null }) });
	}
	const isApplyLocked = (themeId: string): boolean =>
		applied.busy || !!applyBlockedReason || !catalog?.deckWritable || !!errorFor(themeId) || !!refusalOf(themeId, deckLanguage);
	const requestBlocked = $derived(session.problem || catalog?.held || catalog?.issues.some(({ file }) => file.startsWith('themes/' + selectedId + '/')));
	/** 요청에 적는 견본의 말과 비율. 처음 보이는 한국어 16:9는 적지 않는다 */
	const specimenNote = (theme: ThemeMeta) =>
		(!deck && languageOf(theme) === 'en' ? ' · 영어 견본' : '') + (height === 800 ? ' · 16:10' : '');
	let left = false;
	/** 저장하는 동안 다른 테마로 옮겼으면 지금 보고 있는 판정 칸을 건드리지 않는다. */
	function unfoldRequest(theme: string) {
		if (!left && selectedId === theme) judging = true;
	}
	/** 보고 있는 테마의 실패는 판정 칸이 알린다. */
	function settled(theme: ThemeMeta) {
		if (!left && selectedId !== theme.id) warnUnsaved(theme, session.editor(theme.id), () => { judging = true; void choose(theme.id); });
	}
	const errorFor = (id: string) => errors.filter((error) => error.theme === id).map((error) => error.message).join(' ');

	$effect(() => {
		if (!selectedId) return;
		const set = params.get('set');
		if (params.get('theme')) automatic = undefined;
		else if (automatic?.id !== selectedId || automatic.set !== set) automatic = { set, id: selectedId };
		if (selection.replaceTheme && !candidate) void update({ theme: selection.replaceTheme });
	});

	$effect(() => {
		const id = selectedId;
		if (!id) return;
		untrack(() => session.open(id));
		clearUnsaved(id);
	});

	// 주소나 선택 칸에서 고른 테마의 줄과 판정 칸이 화면 밖이면 보인다. 그림이나 판만 바뀔 때는 움직이지 않는다.
	// 남긴 요청이 뒤늦게 실려 판정 칸이 길어지면 줄을 다시 맞춘다. 그 사이 스크롤했으면 그 자리에 둔다.
	const wanted = $derived(!large && !detail && info && params.get('theme') ? selectedId : undefined);
	let aligned: { id: string; dock: number; y: number } | undefined;
	$effect(() => {
		if (!wanted) { aligned = undefined; return; }
		const [id, height] = [wanted, dock];
		if (aligned?.id === id && (aligned.dock === height || Math.abs(window.scrollY - aligned.y) > 1)) return;
		void tick().then(() => {
			if (wanted !== id || dock !== height) return;
			const review = document.querySelector(`[data-review="${id}"]`);
			// 같은 테마에서 판정 칸 안을 스크롤한 자리는 지킨다.
			if (aligned?.id !== id || !review?.closest('.docked')?.scrollTop) review?.scrollIntoView({ block: 'nearest' });
			document.querySelector(`[data-theme-row="${id}"]`)?.scrollIntoView({ block: 'nearest' });
			aligned = { id, dock: height, y: window.scrollY };
		});
	});

	$effect(() => {
		if (!latest || pending) return;
		if (latest !== generation?.id) void refresh();
		latest = undefined;
	});

	onMount(() => {
		let events: ReturnType<typeof openEvents>;
		let retry: ReturnType<typeof setTimeout> | undefined;
		let checking: Promise<boolean> | undefined;
		// 구독할 때의 인사는 지금 상태일 뿐 바뀌었다는 뜻이 아니다. 첫 조회 뒤에 빠진 알림은 구독한 때의 판으로 가린다.
		const greeted = (event: Event) => event instanceof MessageEvent && event.lastEventId.startsWith('greeting:');
		const metadata = () => { revision++; void session.refresh(); };
		const redraw = () => {
			// 구독 뒤 목록과 장면을 둘 다 다시 읽으면 앞선 목록의 판 대조는 필요 없다.
			if (checking) { checking = undefined; connection = 'ready'; }
			metadata();
			reload++;
		};
		function connect() {
			clearTimeout(retry);
			retry = undefined;
			events?.close();
			events = openEvents(eventsUrl);
			// 이미 열린 공유 연결에는 구독 인사가 다시 오지 않는다. 그때는 연결 뒤에 시작한 조회다.
			if (events.readyState === EventSource.OPEN && connection === 'waiting') connection = 'ready';
			events.addEventListener('library', () => connection === 'waiting' ? redraw() : metadata());
			events.addEventListener('decks', (event) => { if (!greeted(event)) redraw(); });
			events.addEventListener('subscribed', async (event) => {
				if (!(event instanceof MessageEvent) || connection !== 'waiting') return;
				const request = checking = session.missed(event.lastEventId);
				const missed = await request;
				if (checking !== request || left) return;
				checking = undefined;
				connection = 'ready';
				if (missed) redraw();
			});
			events.addEventListener('open', () => {
				if (connection !== 'lost') return;
				connection = 'ready';
				redraw();
			});
			events.addEventListener('error', () => {
				checking = undefined;
				connection = 'lost';
				// 잠깐 끊긴 연결은 EventSource가 잇는다. 502처럼 끝난 연결만 새로 연다.
				if (events.readyState !== EventSource.CLOSED) return;
				events.close();
				retry = setTimeout(connect, 3000);
			});
			events.addEventListener('build', (event) => {
				const id = event instanceof MessageEvent && built(event.data);
				if (!id) return;
				latest = id;
				if (!greeted(event) || id !== generation?.id) redraw();
			});
		}
		reconnectEvents = () => {
			if (events?.readyState === EventSource.CLOSED) connect();
		};
		if (Object.keys(returning).length) void tick().then(() => { if (!left) void update(returning); });
		void session.refresh();
		connect();
		return () => {
			left = true;
			reconnectEvents = undefined;
			for (const { id } of themes) clearUnsaved(id);
			clearTimeout(retry);
			events.close();
			session.stop();
		};
	});

	$effect(() => {
		const abort = new AbortController();
		void revision;
		readJson('/api' + prefix + '/library', abort.signal).then(readDirectory).then((book) => {
			if (abort.signal.aborted) return;
			directory = book;
			sourceError = !book;
		}).catch(() => { if (!abort.signal.aborted) sourceError = true; });
		readJson(prefix + '/decks.json', abort.signal).then(readDecks).then((list) => {
			if (abort.signal.aborted) return;
			decks = list;
			deckError = false;
		}).catch(() => { if (!abort.signal.aborted) deckError = true; });
		return () => abort.abort();
	});

	// 409도 그림 오류로 도착한다. 입력 판이 그대로라면 실패한 칸만 수동으로 다시 그린다.
	function check() {
		if (!checkPending) { checkPending = true; reload++; }
	}

	$effect(() => {
		const abort = new AbortController();
		const currentReload = reload;
		const currentUrl = stopsUrl;
		if (previous !== currentUrl) {
			previous = currentUrl;
			loaded = undefined;
			stopsConfirmed = undefined;
			failure = '';
		}
		stopsLoading = true;
		loadStops(currentUrl, abort.signal).then((value) => {
			if (abort.signal.aborted) return;
			loaded = value.info ? { url: currentUrl, info: value.info } : undefined;
			stopsConfirmed = value.info && !value.failure ? { url: currentUrl, reload: currentReload } : undefined;
			failure = value.failure;
		}).catch(() => {
			if (abort.signal.aborted) return;
			stopsConfirmed = undefined;
			failure = loaded?.url === currentUrl
				? (deck
					? '장면 목록을 다시 불러오지 못했습니다. 마지막으로 확인한 덱을 표시하며, 다시 불러오기 전까지 테마를 적용할 수 없습니다.'
					: '장면 목록을 다시 불러오지 못했습니다. 마지막으로 확인한 덱을 표시합니다.')
				: '장면 목록을 불러오지 못했습니다.';
		}).finally(() => {
			if (!abort.signal.aborted) {
				stopsLoading = false;
				checkPending = false;
			}
		});
		return () => abort.abort();
	});

	function reread() {
		reconnectEvents?.();
		revision++;
		reload++;
		void session.refresh();
	}

	function update(patch: Record<string, string | null>) {
		const next = new SvelteURLSearchParams(query);
		if ('deck' in patch && patch.deck !== deck) {
			next.delete('segment');
			next.delete('beat');
		}
		if ('theme' in patch && patch.theme !== params.get('theme')) {
			next.delete('request');
			next.delete('candidate');
		}
		for (const [key, value] of Object.entries(patch)) {
			if (value) next.set(key, value);
			else next.delete(key);
		}
		return move(`?${next}`);
	}
	function choose(id: string, patch: Record<string, string | null> = {}) {
		return update({ theme: id, ...(mismatch && { candidate: null }), other: id === other?.id ? selected?.id : params.get('other'), ...patch });
	}
	function jump(index: number) {
		if (index >= 0 && index < total) void update({ stop: String(index) });
	}
	// 누른 단추는 「지금 쓰는 테마」 표시로 바뀌어 사라진다. 초점을 그 테마로 보낸다.
	const applied = deckThemes(async (theme) => {
		await session.refresh();
		await tick();
		if (using === theme) diff.clear();
		if (using !== theme || document.activeElement !== document.body) return;
		(document.querySelector<HTMLElement>(`[data-choose="${theme}"]`) ?? document.getElementById('close-stage'))?.focus();
	}, {
		// 화면을 떠난 뒤에도 알림에서 원래 공간의 테마로 되돌릴 수 있다.
		exists: async (id, themesUrl) => {
			const latest = catalogOf(await readJson(themesUrl, new AbortController().signal));
			if (latest.themes.some((theme) => theme.id === id)) return true;
			if (latest.folderTags?.some((theme) => theme.id === id)) throw new Error('이전 테마를 읽지 못했습니다.');
			return false;
		},
		current: ({ url, target, from, to }) => !left && deckUrl === url && deck === target.id && title === target.title &&
			(diff.snapshot?.slides ?? slideCount) === target.slides && using === from.id && themes.some((theme) => theme.id === to.id) && !isApplyLocked(to.id),
		reload: ({ url }) => {
			if (left || deckUrl !== url) return false;
			reread();
			return true;
		},
		// 누른 뒤에 다른 사람이 테마의 지원 언어나 상태를 바꿨을 수 있다. 목록을 다시 읽은 다음 판단한다.
		refusal: async (id, language) => {
			await session.refresh();
			// 화면을 떠나면 이 조회도 그만둔다. 앞서 읽은 목록으로는 저장하지 않는다.
			if (left) return '테마를 다시 확인하기 전에 화면을 옮겨 덱의 테마를 바꾸지 않았습니다.';
			if (session.problem) return session.problem;
			if (!themes.some((theme) => theme.id === id)) return '테마를 찾지 못했습니다. 다른 곳에서 삭제했을 수 있습니다.';
			return diff.blocked ? applyBlockedReason : refusalOf(id, language);
		}
	});
	$effect(() => {
		if (!using || applied.busy || session.problem || session.refreshing) return;
		const current = [{ workspace, themes: api }, deckUrl, deck, deckToastTitle, using] as const;
		untrack(() => applied.reconcile(...current, nameOf));
	});
	const result = $derived(applied.result(deckUrl));
	function apply(theme: ThemeMeta) {
		if (!deck || !using || slideCount === null || isApplyLocked(theme.id)) return;
		if (diff.status && theme.id !== selectedId) return;
		void choose(theme.id);
		void applied.change({
			space: { workspace, themes: api }, url: deckUrl, title: deckToastTitle, target: { id: deck, title, slides: slideCount, ...diff.snapshot },
			from: { id: using, name: nameOf(using) }, to: { id: theme.id, name: theme.name, tag: tagOf(theme.id) }, landed: !!candidate && theme.id === selectedId
		});
	}
	/** 누른 단추는 사라진다. 그 판을 적용하는 단추로 초점을 옮긴다. */
	async function chooseLatest(id: string) {
		applied.dismiss(deckUrl);
		await choose(id);
		await tick();
		(document.querySelector<HTMLElement>(`[data-use="${id}"]:enabled`)
			?? document.querySelector<HTMLElement>(`[data-choose="${id}"]`) ?? document.getElementById('close-stage'))?.focus();
	}
	async function show(theme: ThemeMeta, index: number, id: string) {
		opener = id;
		finding = false;
		search = '';
		await choose(theme.id, { stop: String(index), large: '1' });
		await tick();
		document.getElementById('close-stage')?.focus({ preventScroll: true });
		window.scrollTo(0, 0);
	}
	async function close() {
		finding = false;
		search = '';
		await update({ large: null });
		await tick();
		(document.getElementById(opener) ?? document.getElementById('expand-' + selected?.id))?.focus();
	}
	function keyboard(event: KeyboardEvent) {
		if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey
			|| modal || pointing || document.querySelector('[role="dialog"]:not([data-state="closed"]),[role="menu"]')
			|| (event.target instanceof Element && event.target.closest('input,select,textarea,[contenteditable=true],[data-slot=sidebar]'))) return;
		if (event.key === 'Escape' && large) {
			event.preventDefault();
			if (finding) void toggleFind();
			else void close();
		}
		if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
			event.preventDefault();
			jump(stop + (event.key === 'ArrowRight' ? 1 : -1));
		}
	}
	async function copy(theme: ThemeMeta) {
		const text = format({ theme: theme.id });
		if (!text) return;
		try {
			await navigator.clipboard.writeText(text);
			copied = theme.name + ' 주소를 복사했습니다.';
		} catch { copied = '복사하지 못했습니다.'; }
	}
</script>

<svelte:window onkeydown={keyboard} />

{#snippet sources(theme: ThemeMeta)}
	<Sources {theme} {source} {directory} {format} folded={!large} onopen={(value) => modal = value} />
{/snippet}

{#snippet availability()}
	{#if workspace && manage && selected && selected.id !== 'default' && folderTag && !draft}
		<ThemeAvailability {workspace} {manage} {deck} {stop} theme={selected.id} tag={folderTag} layout={layoutOf(query)} />
	{/if}
{/snippet}

{#snippet application()}
	<div class="min-w-0 basis-full space-y-2 text-xs break-keep wrap-anywhere" data-theme-application>
		<p class="text-muted-foreground">{workspace ? '‘' + workspace + '’ 실험' : candidate && !mismatch ? '라이브에 반영된 후보' : '라이브'} · 덱의 언어와 글자 설정은 그대로 둡니다. 요소별 글자 설정도 유지합니다.</p>
		{@render availability()}
		{#if mismatch && selectedId && selectedId === params.get('theme') && folderTag}
			<Button variant="outline" class="[@media(hover:none)]:min-h-11" onclick={() => selectedId && chooseLatest(selectedId)}>지금 판 선택</Button>
		{/if}
		{#if result}
			<div class="flex flex-wrap items-center gap-2">
				<p role="status">{result.message}</p>
				{#if result.undo}
					<Button variant="outline" class="[@media(hover:none)]:min-h-11" data-theme-undo disabled={applied.busy} onclick={result.undo}>테마만 되돌리기</Button>
				{:else if result.retry}
					<Button variant="outline" class="[@media(hover:none)]:min-h-11" disabled={applied.busy} onclick={result.retry}>{result.action ?? '다시 시도'}</Button>
				{/if}
			</div>
		{/if}
	</div>
{/snippet}

{#snippet use(theme: ThemeMeta)}
	{#if deck && using}
		<ThemeUse {theme} {using} applying={applied.applying(deckUrl) === theme.id} deckTitle={title} deckId={deck} {showDeckId} {slideCount}
			blockedReason={applyBlockedReason} blockedReasonId={applyBlockId} use={() => apply(theme)}
			refusal={shortRefusal(theme)} warning={languageWarning(deckLanguage, theme)} locked={isApplyLocked(theme.id)} />
	{/if}
{/snippet}

{#snippet insertTemplate()}
	{#if currentPlace?.label}
		<SpecimenInsert layout={SPECIMEN_LAYOUTS[currentPlace.slide - 1]} {workspace} {decks} {duplicateDecks}
			writable={!!catalog?.deckWritable} {deckError} />
	{/if}
{/snippet}

{#snippet useEnlarged(theme: ThemeMeta)}
	{#if deck && using}
		<ThemeUse {theme} {using} prominent applying={applied.applying(deckUrl) === theme.id} deckTitle={title} deckId={deck} {showDeckId} {slideCount}
			blockedReason={applyBlockedReason} blockedReasonId={applyBlockId} use={() => apply(theme)}
			refusal={shortRefusal(theme)} warning={languageWarning(deckLanguage, theme)} locked={isApplyLocked(theme.id)} />
	{/if}
{/snippet}

{#snippet requestPreview(overlay: Snippet<[HTMLIFrameElement]>)}
	{#if selected && info}
		<!-- 요청 기록에는 기준이 없다. 표시한 자리가 다른 그림에 놓이지 않게 늘 같은 그림을 쓴다. -->
		<ThemeStage src={url(selected, 'capture')} name={selected.name} {stop} {ratio} {check} {overlay} onshow={(value) => pointing = value} />
		{#if info.withoutType && applying}<p class="mt-2 text-xs text-muted-foreground" data-without-type>요청의 그림에는 덱 전체 글자 설정을 반영하지 않습니다.</p>{/if}
	{/if}
{/snippet}

{#snippet inspect(frame: HTMLIFrameElement)}
	{#if selected}<ThemeInspectOverlay {inspection} {frame} of={picture} {stop} {canvas} />{/if}
{/snippet}

{#snippet compareAll()}
	{#if !draft && (diff.blocked || (deck && (diff.status || (selected && using && selected.id !== using))))}
		<ThemeDiff {diff} current={using ? nameOf(using) : ''} candidate={selected?.name ?? ''} {canvas} {check}
			enabled={!!using && !!selected && using !== selected.id && stopsSynced && !errorFor(selected.id) && !applied.busy} />
	{/if}
{/snippet}

{#snippet editButton(theme: ThemeMeta)}
	<Button id="edit-theme" variant="outline" class="[@media(hover:none)]:min-h-11" disabled={!drafts.has(theme.id) && (!css || !total || !!errorFor(theme.id))}
		onclick={() => startDraft(theme)}>{drafts.has(theme.id) ? '초안 이어서 편집' : '초안 편집'}</Button>
{/snippet}

{#snippet editPanel()}
	{#if draft}
		{#if original}
			<ThemeDraft {workspace} spec={original} input={draft.input} errors={preview?.errors ?? {}} notices={preview?.notices ?? {}} {changed} {fontMissing}
				restricted={catalog?.writable ? '' : workspace ? '읽기 전용 공간이나 파일 편집용 작업 사본에서는 화면에서 저장할 수 없습니다. ' : '읽기 전용 공간에서는 저장할 수 없습니다. '}
				candidate={draft.candidate} {previewReady} tag={folderTag ?? null} accept={acceptSource}
				canOpen={themes.some((theme) => theme.id === draft?.candidate.form.saved && styleOf(theme))}
				open={openCandidate} save={saveCandidate} change={changeDraft} cancel={cancelDraft} />
		{:else}
			<Button variant="outline" class="[@media(hover:none)]:min-h-11" onclick={cancelDraft}>초안 취소</Button>
		{/if}
		{#if reading.failed}{@render unreadSpec()}
		{:else if !reading.spec && css}<p role="status">테마의 값을 불러오고 있습니다.</p>{/if}
	{/if}
{/snippet}

{#snippet judge()}
	{#if selected && catalog}
		<section aria-label={selected.name + ' 평가와 상태'} data-review={selected.id}
			class={['min-w-0', narrow && 'border border-border bg-muted px-3 py-2', !judging && !narrow && 'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3']}>
			{#key selected.id}
				<ThemeReview theme={selected} reasons={catalog.reasons} {editor} writable={session.writable(selected.id) && !errorFor(selected.id)}
					boxed={narrow} {settled} bind:open={judging} />
			{/key}
			{#if judging || (info && total && !errorFor(selected.id))}
				<div class={['flex flex-wrap items-center justify-between gap-x-6 gap-y-2', (judging || narrow) && 'mt-2']}>
					{#if !params.has('request') || params.get('theme') === selected.id}
						{@render requests({ theme: selected.id }, requestBlocked ? null : catalog.writable, info && total && !errorFor(selected.id) ? {
							label: selected.name + ' · ' + (deck ? title + ' ' : '') + caption(stop) + specimenNote(selected), unfold: judging ? undefined : unfoldRequest,
							basis: { picture: ['theme', deck, stop, info.generation, info.input, ...(!deck && languageOf(selected) === 'en' ? ['en'] : [])].join(':'), canvas: info.canvas },
							stop, render: requestPreview
						} : undefined)}
					{:else}
						<p role="alert">요청의 테마를 찾을 수 없습니다.</p>
					{/if}
					{#if judging}
						<div class="flex min-w-0 items-center gap-3 max-sm:w-full max-sm:justify-between">
							<p class="min-w-0 text-xs wrap-anywhere text-muted-foreground" data-usage><span class="font-semibold">쓰는 덱</span> · {used.join(', ') || '없음'}</p>
							{#if folderTag && session.writable(selected.id)}
								<Button variant="destructive" class="[@media(hover:none)]:min-h-11 [@media(hover:none)]:min-w-11"
									disabled={removing || !editor?.editable || !!editor.draft || !!editor.readError}
									onclick={remove}>삭제</Button>
							{/if}
						</div>
					{/if}
				</div>
			{/if}
		</section>
	{/if}
{/snippet}

{#snippet options()}
	{#if !deck && (!specShown || draft)}<SpecimenOptions lang={lang ?? ''} {height} {update} />{/if}
{/snippet}

{#snippet unreadSpec(className?: string)}
	<LoadFailure inline class={className} message="테마의 값을 불러오지 못했습니다." retry={specs.retry} />
{/snippet}

{#snippet facts(theme: ThemeMeta)}
	{@const { spec, failed } = specs.of(styleOf(theme))}
	{#if failed}{@render unreadSpec('mb-2')}{/if}
	<LayoutFacts {spec} other={rows.length === 2 ? specs.of(styleOf(theme === rows[0] ? rows[1] : rows[0])).spec : null} />
{/snippet}

{#snippet copyButton(theme: ThemeMeta)}
	<Button variant="ghost" size="icon" class="[@media(hover:none)]:min-w-11" aria-label={theme.name + ' 에이전트용 주소 복사'} title={'theme:' + theme.id} onclick={() => copy(theme)}><AtSign /></Button>
{/snippet}

<div class="min-w-0 break-keep wrap-anywhere [&_button]:transition-none" data-comparison>
	<ThemeToolbar bind:height={toolbarHeight} bind:toolbarElement {selection} {themes} {directory} {decks} {duplicateDecks} {deck} set={params.get('set') ?? ''} {pair} {detail} {large} {inspecting} {applying} {total} {stop} {places}
		usable={!deck && !!catalog?.deckWritable && decks.length > 0} canFind={themes.length > 1} {finding} bind:findButton
		status={copied} {update} {choose} {jump} {close} {toggleFind} {copyButton} {options} />
	{#if large && finding && themes.length > 1}
		<div
			bind:this={findBar}
			class="sticky top-bar z-5 flex flex-wrap items-center gap-2 border-b bg-background px-page py-2 scroll-mt-[calc(var(--spacing-bar)+var(--toolbar-height)+0.5rem)] md:top-[calc(var(--spacing-bar)+var(--toolbar-height))]"
			style:--toolbar-height="{toolbarHeight}px"
			data-theme-find
		>
			<ThemeSearch bind:value={search} bind:input={searchInput} {matches} active={words.length > 0} fullWidth
				onSelect={(id) => void findTheme(id)} onEscapeEmpty={() => void toggleFind()} />
		</div>
	{/if}
	<div class="space-y-4 p-page max-sm:space-y-3 max-sm:pt-2">
	{#if !large && (themes.length > 1 || deck)}
		<div class="flex flex-wrap items-start gap-2" data-theme-find>
			{#snippet compareTarget()}
				<ThemeTargetBar {application} mode="compare" {deck} {title} {showDeckId} {duplicateDecks} {slideCount} usingId={using} usingName={using ? nameOf(using) : null}
					{selected} place={currentPlace} {stop} {total} {editHref} {decks}
					{applyBlockedReason} {applyBlockId} language={languageText}
					canChooseDeck={!deck && !!catalog?.deckWritable && decks.length > 0}
					chooseDeck={(id) => void update({ deck: id, stop: '0' })} />
			{/snippet}
			{#snippet filters()}
				<ThemeFilter language={params.get('language') ?? ''} status={params.get('status') ?? ''} empty={noMatch} update={filter} />
			{/snippet}
			{#if themes.length > 1}
				<ThemeSearch bind:value={search} {matches} active={words.length > 0} below={filters} beside={compareTarget}
					onSelect={(id) => void findTheme(id)} />
			{:else}
				{@render compareTarget()}
			{/if}
			{@render options()}
		</div>
	{:else if !large}
		{@render options()}
	{/if}
	{#if !deck}{@render availability()}{/if}
	{#each lostDrafts as [id, item] (id)}
		<div role="alert" class="space-y-2 text-xs">
			<p>‘{id}’ 테마의 원본을 찾을 수 없습니다. 원본이 돌아오면 초안을 이어서 편집할 수 있습니다.</p>
			<p>{fields.flatMap(([name, label]) => item.input[name] === undefined ? [] : [label + ' ' + item.input[name]]).join(' · ')}</p>
			<Button variant="outline" class="[@media(hover:none)]:min-h-11" onclick={() => drafts.delete(id)}>‘{id}’ 초안 취소</Button>
		</div>
	{/each}
	{#if unread}<LoadFailure inline={!!catalog} message={unread} retry={reread} />{/if}
	{#each errors.filter((entry) => !(large || detail ? entry.theme === selectedId : rows.some((t) => t.id === entry.theme))) as error, i (i)}
		<p data-theme-error={error.theme}>{error.theme} {error.message}</p>
	{/each}
	{#if catalog && themes.every((theme) => theme.id === 'default')}
		<p>기본 테마만 있습니다. <a class="underline underline-offset-4" href="https://github.com/bet-lab/presentation-hub/blob/main/skills/absorbing-themes/SKILL.md">테마 흡수 방법</a></p>
	{/if}
	{#if using && !rows.some((theme) => theme.id === using)}
		<p data-using-elsewhere>‘{deckToastTitle}’ 덱은 지금 ‘{nameOf(using)}’ 테마를 씁니다.</p>
	{/if}
	{#if !large}{@render compareAll()}{/if}
	{#if info?.withoutType && !applying && !inspecting}<p class="text-muted-foreground" data-without-type>아래 미리보기에는 덱 전체 글자 설정을 반영하지 않습니다.</p>{/if}
	<div bind:clientWidth={width} class="min-w-0">
		{#if !catalog || (!info && !failure)}
			{#if !session.problem}<p role="status">테마를 준비하고 있습니다.</p>{/if}
		{:else if !selected}
			<p>비교할 테마가 없습니다.</p>
		{:else}
			<div class="flex min-w-0 flex-col gap-4" style:--dock="{narrow ? 0 : dock}px">
				{#if large}
					<div class="min-w-0 space-y-3" data-enlarged>
						{#if errorFor(selected.id) || !total}
							{#if errorFor(selected.id)}<p data-theme-error={selected.id}>{errorFor(selected.id)}</p>{/if}
							{@render editPanel()}
						{:else}
							<div class={['grid items-start gap-x-6 gap-y-4', (inspecting || draft) && 'min-[1100px]:grid-cols-[minmax(0,1fr)_21rem]']}>
								<div bind:offsetHeight={previewHeight} class={['enlarged w-full min-w-0', draft && 'preview']} style:--ratio={ratio} style:--toolbar-height="{toolbarHeight}px">
									{#if modal || pointing}
										<div style:aspect-ratio={ratio} class="bg-canvas"></div>
									{:else}
										{#key enlargedUrl(selected)}
											<ThemeStage src={enlargedUrl(selected)} name={selected.name} {stop} {ratio} {check} keep={inspecting || !!draft} fixed={draft ? canvas : undefined}
												preview={preview?.values} onfonts={(missing) => { shown = missing === undefined ? '' : picture; fontMissing = !!missing; }} overlay={inspecting ? inspect : undefined} />
										{/key}
									{/if}
								</div>
								{#if draft || inspecting}
									<div class="min-w-0 space-y-4" style:--preview-height="{previewHeight}px">
										{#if draft}{@render editPanel()}{:else}{@render editButton(selected)}{/if}
										{#if inspecting}
											<ThemeInspectPanel {inspection} of={picture}
												basis={!deck ? '견본에서 잰 값입니다.' : applying ? '덱에 이 테마를 적용한 결과에서 잰 값입니다.'
													: '테마 비교용 화면에서 잰 값입니다. 덱 전체 글자 설정은 뺐고, 요소에 따로 정한 값은 남아 있습니다.'} />
										{/if}
									</div>
								{/if}
							</div>
						{/if}
						<div class="xl:hidden empty:hidden">{@render options()}</div>
						<ThemeTargetBar {application} mode="enlarged" {insertTemplate} editTheme={draft || inspecting ? undefined : editButton} {deck} {title} {showDeckId} {duplicateDecks} {slideCount} usingId={using} usingName={using ? nameOf(using) : null}
							{selected} place={currentPlace} {stop} {total} {editHref} {decks}
							{applyBlockedReason} {applyBlockId} language={languageText}
							canChooseDeck={!deck && !!catalog?.deckWritable && decks.length > 0}
							chooseDeck={(id) => void update({ deck: id, stop: '0' })} useAction={draft ? undefined : useEnlarged} />
						<!-- 그림을 밀어내지 않게 적용 단추 아래에 둔다. -->
						{@render compareAll()}
						{@render sources(selected)}
						{#if selected.reinterpret.length}<Reinterpretation theme={selected} />{/if}
					</div>
				{:else if detail}
					<div class="min-w-0 space-y-4" data-detail={selected.id}>
						<div class="flex flex-wrap items-center gap-2 [@media(hover:none)]:[&_[data-slot=button]]:min-h-11 [@media(hover:none)]:[&_[data-slot=button]]:min-w-11">
							<h2 class="min-w-0 text-base font-semibold break-keep wrap-anywhere">{selected.name}</h2>
							<span class="text-2xs text-muted-foreground">{statuses[selected.status]}</span>
							{@render copyButton(selected)}
							{@render use(selected)}
							<div role="group" aria-label="상세 보기" class="ml-auto flex gap-1">
								<ToggleButton pressed={!specShown} onclick={() => update({ spec: null })}>{deck ? '슬라이드' : '견본'}</ToggleButton>
								<ToggleButton pressed={specShown} onclick={() => update({ spec: '1', theme: selected?.id ?? null })}>스펙</ToggleButton>
								{@render editButton(selected)}
							</div>
						</div>
						{#if errorFor(selected.id)}
							<p data-theme-error={selected.id}>{errorFor(selected.id)}</p>
						{:else if specShown}
							{const { spec, failed } = $derived(reading)}
							{#if spec}<ThemeSpec theme={selected} {spec} />
							{:else if failed}{@render unreadSpec()}
							{:else}<p role="status">{css ? '테마의 값을 불러오고 있습니다.' : '이 테마는 지금 빌드에 들어 있지 않아 값을 읽을 수 없습니다.'}</p>{/if}
						{:else}
							<ThemeGallery theme={selected} {places} {total} {stop} {ratio} layouts={deck ? [] : SPECIMEN_LAYOUTS}
								src={(index) => url(selected, 'thumbnails/' + index)} {check} {watchPicture} show={(index, id) => show(selected, index, id)} />
						{/if}
					</div>
				{:else}
					<div data-board class="min-w-0 space-y-3">
						{#if !pair && total}
							<div class="grid gap-2" style:grid-template-columns={'repeat(' + count + ', minmax(0, 1fr))'}>
								{#each visiblePlaces as { index, place } (index)}
									<ToggleButton variant="ghost" class="min-w-0 px-1 [@media(hover:none)]:min-h-11 aria-pressed:text-selected"
										title={caption(index)} pressed={index === stop} onclick={() => jump(index)}>
										<span class="truncate">{columnLabel(place, index, total)}</span>
										{#if place && place.totalStops !== place.totalSlides}
											<span class="shrink-0 text-2xs text-muted-foreground max-sm:hidden">({place.stop}/{place.totalStops})</span>
										{/if}
									</ToggleButton>
								{/each}
							</div>
						{/if}
						<div class={['grid gap-4', abreast ? 'grid-cols-2' : 'grid-cols-1']}>
							{#each rows as theme (theme.id)}
								<ThemeRow {theme} decks={usersOf(theme.id)} chosen={theme === selected} comparing={theme === other} unsaved={theme === selected ? '' : unsavedState(session.editor(theme.id))} problem={errorFor(theme.id)} {visible} {stop} {ratio} {caption}
									src={(index) => url(theme, 'thumbnails/' + index)} {check} {watchPicture}
									choose={() => choose(theme.id)} show={(index, id) => show(theme, index, id)} use={deck && using ? use : undefined} {sources} {copyButton} facts={pair ? facts : undefined} />
								{#if narrow && theme === selected}<div class={['min-w-0', abreast && 'order-last col-span-full']}>{@render judge()}</div>{/if}
							{/each}
						</div>
					</div>
				{/if}
				{#if !draft && (large || detail || !narrow)}
					<div class={['min-w-0', !narrow && 'docked']} bind:offsetHeight={dock}>{@render judge()}</div>
				{/if}
			</div>
		{/if}
	</div>
	</div>
</div>

<style>
	/* 본문의 폭을 다 쓰되, 낮은 창에서는 머리줄과 도구 줄, 접은 판정 칸 사이에 한 장이 다 보이는 데까지만 키운다. */
	.enlarged { max-width: max(20rem, calc((100svh - 9.25rem) * (var(--ratio)))); }
	@media (width >= 1100px) {
		.preview { position: sticky; top: calc(var(--spacing-bar) + var(--toolbar-height) + 1rem); }
	}
	@media (width < 48rem) and (height >= 40rem) and (orientation: portrait) {
		.preview { position: sticky; top: var(--spacing-bar); z-index: 2; }
	}
	/* 판정 칸은 창 아래에 붙어 고른 테마와 함께 보인다. 낮은 창에서는 그림을 가리므로 붙지 않는다. */
	@media (height >= 37.5rem) {
		.docked {
			position: sticky; bottom: 0; z-index: 4; max-height: 50svh; overflow-y: auto;
			margin: 0 calc(-1 * var(--spacing-page)) calc(-1 * var(--spacing-page)); padding: 0.5rem var(--spacing-page);
			border-top: 1px solid var(--border); background: var(--background);
		}
		:is([data-board], [data-enlarged]) :global(:is(section, button, summary)) { scroll-margin-block: 7rem calc(var(--dock) + 0.5rem); }
	}
	@media (width < 48rem) and (height >= 40rem) and (orientation: portrait) {
		/* 초안으로 이동할 때 위에 붙인 미리보기 아래로 입력칸을 내린다. */
		[data-enlarged] .preview + div :global(:is(section, form, button, input, select)) {
			scroll-margin-top: calc(var(--spacing-bar) + var(--preview-height) + 1rem);
		}
	}
</style>
