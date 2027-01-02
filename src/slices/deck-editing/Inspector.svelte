<script lang="ts">
	import { onDestroy, tick, untrack } from 'svelte';
	import { showResult } from '$hub-ui/parts/result-toast.ts';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as Field from '$hub-ui/ui/field/index.ts';
	import * as ToggleGroup from '$hub-ui/ui/toggle-group/index.ts';
	import DeckScreenLink from './DeckScreenLink.svelte';
	import { followersOf } from './take-follow.client.ts';
	import { sceneIn } from './take-view.client.ts';
	import AdjustList from './AdjustList.svelte';
	import { PanelsTopLeft } from '@lucide/svelte';
	import ColumnPanel from './ColumnPanel.svelte';
	import { createDeckRatio, type RatioSearch } from './deck-ratio.client.ts';
	import DeckRatio from './DeckRatio.svelte';
	import DeckType from './DeckType.svelte';
	import type { PinPanel } from './editor-pins.svelte.ts';
	import type { BoxPick, EditorPart } from './editor.client.ts';
	import type { ElementTool } from './element-tool.svelte.ts';
	import ElementPanel from './ElementPanel.svelte';
	import { beatNotes, itemAt, openField, submit, themeOptions } from './inspector.client.ts';
	import { readInspectorLibrary, type InspectorLibrary } from './inspector.wire.ts';
	import InspectorFields from './InspectorFields.svelte';
	import InspectorChoice from './InspectorChoice.svelte';
	import InspectorInput from './InspectorInput.svelte';
	import type { PictureTurns } from './picture-turns.client.ts';
	import SceneMigration from './SceneMigration.svelte';
	import { bodyTexts } from './segment-search.client.ts';
	import type { MigrationReport } from './migrate-scenes.client.ts';
	import SegmentFit from './SegmentFit.svelte';
	import { lookOwner } from './take-view.client.ts';
	import { themeLanguages } from './theme-languages.svelte.ts';

	let { view, actions, resuming, pins, regions, tool, turns, undo, picked = $bindable() }: EditorPart & {
		pins: PinPanel; regions: number; tool: ElementTool; turns: PictureTurns; undo(): void; picked: BoxPick | null;
	} = $props();
	const part = $derived({ view, actions, resuming });
	const segment = $derived(view.segment);
	const linkedDesigns = $derived(segment?.takes ? Object.keys(followersOf(segment, sceneIn(view.generation))).length : 0);
	const scene = $derived(view.generation.sceneMetas.scenes.find((item) => item.id === segment?.scene));
	let panel = $state<HTMLElement>();
	let tab = $state(typeof location !== 'undefined' && new URLSearchParams(location.search).get('panel') === 'deck' ? 'deck' : 'content');
	const selectedRequest = $derived(pins.expanded ? pins.active ? 'writing' : pins.selection : null);
	let requests = $derived(selectedRequest !== null);
	const section = $derived(requests ? 'requests' : segment ? tab : 'deck');

	export async function rename() {
		requests = false;
		tab = 'deck';
		await tick();
		const field = panel?.querySelector<HTMLInputElement | HTMLTextAreaElement>('[data-at="title"]');
		field?.focus();
		field?.select();
		field?.scrollIntoView({ block: 'nearest' });
	}
	let library = $state.raw<InspectorLibrary | null>(null);
	let failed = $state(false);
	let retry = $state(0);
	/** 찾아갈 글의 자리. 그 구간에 있고 무대에서 새로 고르지 않는 동안 목록이 그 글의 항목을 연다 */
	let lead = $state.raw<{ segment: string | null; at: string; picks: number; count: number }>({ segment: null, at: '', picks: -1, count: 0 });
	const context = $derived({
		...part, library, picked, pick, at: lead.picks === tool.picks && lead.segment === segment?.id ? lead.at : tool.picked?.place.at,
		picks: tool.picks + lead.count, tool, turns
	});
	const languages = themeLanguages();
	const UNSET = 'unset';
	const language = $derived(view.deck.language);
	const themes = $derived(library ? themeOptions(library, view.generation, language, languages) : []);
	const currentTheme = $derived(library?.themes.find((entry) => entry.id === view.deck.theme));
	const asset = $derived(library?.assets.find((entry) => entry.id === view.asset));
	const space = $derived(view.workspace);
	const version = $derived(view.library);
	let issue = $state('');
	// 실패한 장으로 옮겨 가도 까닭을 읽도록, 선택이 아닌 덱의 판에 결과를 묶는다.
	let migration = $state.raw<MigrationReport | null>(null);
	$effect(() => {
		if (migration && migration.deck !== view.deck) migration = null;
	});
	// 찾는 동안 다른 탭을 봐도 이어지게 덱 설정 칸이 아니라 여기서 맡는다.
	let search = $state.raw<RatioSearch | null>(null);
	const ratio = untrack(() => createDeckRatio({
		current: actions.current, commit: actions.commit, saved: actions.saved, regions: () => regions,
		publish: (next) => { search = next; }, tell: showResult
	}));
	$effect(() => {
		void view.deck;
		ratio.check();
	});
	onDestroy(ratio.cancel);
	$effect(() => {
		void version;
		void retry;
		const controller = new AbortController();
		const base = space === undefined ? '/api' : '/api/w/' + encodeURIComponent(space);
		library = null;
		failed = false;
		void fetch(base + '/library', { cache: 'no-store', redirect: 'error', signal: controller.signal })
			.then(async (response) => {
				if (!response.ok) throw new Error();
				const data = readInspectorLibrary(await response.json());
				if (!controller.signal.aborted) library = data;
			})
			.catch(() => { if (!controller.signal.aborted) failed = true; });
		return () => controller.abort();
	});

	// 무대의 글을 고치러 오면 어느 탭을 보고 있었든 그 칸을 연다.
	$effect(() => {
		const to = tool.goal;
		if (!to) return;
		untrack(() => {
			tool.arrive();
			requests = false;
			tab = 'content';
			issue = '';
			// 장면이 한 글을 두 곳에 그리면 고른 요소의 자리로는 몇째 항목인지 알 수 없다. 목록은 찾아갈 칸의 자리를 따른다. 같은 글을 다시 찾아도 접힌 목록을 펼친다.
			if (segment && tool.picked) lead = { segment: segment.id, at: to.at, picks: tool.picks, count: lead.count + 1 };
		});
		void tick().then(() => openField(panel, to.at));
	});
	// 이어서 쓸 글의 칸이 있는 탭과 목록 항목을 연다. 글은 그 칸이 받는다.
	$effect(() => {
		const to = resuming;
		if (!to) return;
		untrack(() => {
			requests = false;
			tab = to.segment === null ? 'deck' : to.at.startsWith('notes') ? 'notes' : 'content';
			lead = { segment: to.segment, at: to.at, picks: tool.picks, count: lead.count + 1 };
			const box = segment?.scene === 'free-layout' ? itemAt(to.at, ['boxes']) : undefined;
			if (box !== undefined) pick(box);
		});
	});

	function footerField(key: 'text' | 'date', value: string, preview?: boolean) {
		const footer = { ...actions.current().deck.footer };
		if (value.trim()) footer[key] = value;
		else delete footer[key];
		return submit(part, { kind: 'setDeck', footer: footer.text || footer.date ? footer : null }, preview);
	}

	/** 슬라이드에 적은 본문. 발표자 노트와 덱의 제목은 언어를 짐작하는 데 쓰지 않는다 */
	const written = () => view.deck.segments.flatMap(({ scene: id, props }) =>
		bodyTexts(props, view.generation.sceneMetas.scenes.find((meta) => meta.id === id)?.fields));

	/** 맞지 않는 테마는 새로 적용하지 않고 까닭과 쓸 수 있는 테마를 알린다. 이미 쓰는 테마는 그대로 둔다 */
	function chooseTheme(next: string): string {
		const theme = library?.themes.find(({ id }) => id === next);
		if (!library || !theme || !themes.some(({ value }) => value === next) || actions.current().library !== view.library) return '테마 목록을 다시 확인하세요.';
		return languages?.refusal(language, theme, library.themes) || submit(part, { kind: 'setDeck', theme: next });
	}

	function pick(index: number) {
		if (segment) picked = { segment: segment.id, index, by: 'list' };
	}
	function locate() {
		panel?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
	}
</script>

<section bind:this={panel} class="inspector isolate grid min-h-0 min-w-0 grid-cols-1 content-start bg-background text-xs" aria-label="속성" data-inspector>
	<header class={['grid gap-2 border-b px-3 has-[p]:pb-2', { pointing: pins.pointing }]}>
		<ToggleGroup.Root type="single" spacing={1} class="w-full flex-wrap" aria-label="속성 보기" disabled={pins.active}
			bind:value={() => section, (next) => {
				if (!next) return;
				requests = next === 'requests';
				if (!requests) tab = next;
				issue = '';
			}}>
			{#each [['content', '내용'], ['notes', '노트'], ['deck', '덱 설정'], ['requests', '요청']] as [key, text] (key)}
				<ToggleGroup.Item value={key} disabled={!segment && (key === 'content' || key === 'notes')}
					class="h-10 flex-1 rounded-none border-b-2 border-transparent px-1 text-muted-foreground hover:text-foreground aria-checked:border-selected data-[state=on]:bg-transparent aria-checked:font-semibold aria-checked:text-selected [@media(hover:none)]:h-11">
					{text}
				</ToggleGroup.Item>
			{/each}
		</ToggleGroup.Root>
		{#if view.readOnly}
			<span class="pb-2 text-2xs text-muted-foreground">{requests && pins.canCreate ? '새 요청만 가능' : '읽기 전용'}</span>
		{/if}
		{#if !requests && failed}
			<div role="status">테마와 애셋 목록을 읽지 못했습니다.
				<Button size="sm" variant="outline" onclick={() => retry++}>다시 읽기</Button>
			</div>
		{:else if !requests && view.asset && library}
			<p role="status" class="text-2xs">{asset ? asset.title + ' · 넣을 그림이나 영상 칸에서 「애셋 선택」을 누르세요.' : '선택한 애셋이 여기에 없습니다.'}</p>
		{/if}
		<Button class="error-link text-destructive" variant="outline" size="sm" onclick={locate} data-goto-error>오류 위치로 이동</Button>
	</header>
	{#if requests}
		<div class="min-w-0 overflow-y-auto">{@render pins.side()}</div>
	{/if}
	<div class={['grid min-h-0 min-w-0 grid-cols-1 content-start gap-4 overflow-y-auto p-3', section === 'content' && 'bg-muted']} hidden={requests} data-inspector-scroll>
		{#if section === 'deck'}
			<h2 class="font-semibold">덱 설정</h2>
			<InspectorInput {part} shared at="title" label="덱 제목" value={view.deck.title}
				change={(title, preview) => submit(part, { kind: 'setDeck', title: String(title) }, preview)} />
			<DeckRatio deck={view.deck} writable={view.writable} {ratio} {search} />
			{#if languages}
				<InspectorChoice label="언어" name="language" disabled={!view.writable} value={language ?? UNSET}
					options={[{ value: UNSET, label: '미확인' }, ...languages.choices.map(({ id, name }) => ({ value: id, label: name }))]}
					description={language ? '' : languages.suggestion(written())}
					choose={(next) => submit(part, { kind: 'setDeck', language: languages.choices.find(({ id }) => id === next)?.id ?? null })} />
			{/if}
			<!-- 언어를 바꾸면 앞의 언어로 거절한 까닭을 걷는다. -->
			{#key language}
				<InspectorChoice label="테마" name="theme" options={themes} disabled={!view.writable || !library}
					value={view.deck.theme} fallback={currentTheme?.status === 'retired' ? currentTheme.name + ' · 사용 안 함' : view.deck.theme}
					description={currentTheme && languages?.warning(language, currentTheme)} choose={chooseTheme} />
			{/key}
			{#if !view.peek && view.deck.segments.length}
				<DeckScreenLink {view} {actions} to="themes" variant="outline">이 덱으로 테마 비교</DeckScreenLink>
			{/if}
			<label class="flex min-h-8 items-center gap-2 [@media(hover:none)]:min-h-11">
				<input type="checkbox" disabled={!view.writable} checked={view.deck.pageFrame === true}
					onchange={(event) => {
						issue = submit(part, { kind: 'setDeck', pageFrame: event.currentTarget.checked || null });
						if (issue) event.currentTarget.checked = view.deck.pageFrame === true;
					}} />
				쪽 번호와 출처 표시
			</label>
			{#if issue}<Field.Error>{issue}</Field.Error>{/if}
			{#if view.deck.pageFrame}
				<div class="grid min-w-0 gap-3 [@media(hover:none)]:[&_input]:min-h-11 [@media(hover:none)]:[&_textarea]:min-h-11" data-deck-footer>
					<InspectorInput {part} shared at="footer.text" label="공통 바닥글" breaks value={view.deck.footer?.text ?? ''}
						change={(text, preview) => footerField('text', String(text), preview)} />
					<div class="grid min-w-0 grid-cols-[minmax(0,1fr)_6rem] gap-2">
						<InspectorInput {part} shared at="footer.date" label="날짜" value={view.deck.footer?.date ?? ''}
							change={(date, preview) => footerField('date', String(date), preview)} />
						<InspectorInput {part} shared at="firstPage" label="첫 쪽 번호" value={view.deck.firstPage ?? 1}
							number={{ kind: 'number', label: '첫 쪽 번호', description: null, min: 1, max: 9999, step: 1, unit: null }}
							change={(page, preview) => Number.isSafeInteger(page)
								? submit(part, { kind: 'setDeck', firstPage: page === 1 ? null : Number(page) }, preview)
								: '첫 쪽 번호는 1부터 9999까지의 정수로 입력하세요.'} />
					</div>
				</div>
			{/if}
			<DeckType {view} {actions} />
		{:else if segment}
			<!-- 쓰는 버전이 바뀌면 칸을 새로 만든다. 쓰던 글이 다른 버전에 들어가지 않고, 적지 못한 글은 따로 남는다. -->
			{#key lookOwner(segment)}
				{#if section === 'notes'}
					<h2 class="font-semibold">발표 노트</h2>
					<InspectorInput {part} at="notes" label="슬라이드 노트" multiline value={segment.notes ?? ''}
						change={(notes, preview) => submit(part, { kind: 'setNotes', id: segment.id, notes: String(notes) || null }, preview)} />
					{#each segment.beats as beat, i (beat.at)}
						<InspectorInput {part} at={'notes@' + beat.at} label={i + 2 + '번째 장면 노트'} multiline value={beat.notes ?? ''}
							change={(text, preview) => {
								const op = beatNotes(actions.current(), i, String(text));
								return op ? submit(part, op, preview) : '장면을 다시 확인하세요.';
							}} />
					{/each}
				{:else}
					<ElementPanel {view} {actions} {tool} {undo} {pins} />
					{#if segment.scene !== 'free-layout'}<ColumnPanel {tool} />{/if}
					<AdjustList {view} {actions} {tool} />
					<div class="grid min-w-0 gap-1.5 border-b pb-3">
						<h2 class="flex items-start gap-2 text-sm font-semibold wrap-anywhere">
							<PanelsTopLeft class="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
							{scene?.name ?? segment.scene}
						</h2>
						{#if !tool.picked && !view.readOnly}
							<p class="pl-6 text-2xs text-muted-foreground" data-element-hint>
								{segment.scene === 'free-layout' ? '글 상자를 눌러 글꼴과 정렬을 바꾸세요.' : '슬라이드의 글이나 그림을 눌러 서식을 바꾸세요.'}
							</p>
						{/if}
						{#if segment.part}
							<p class="pl-6 text-2xs text-muted-foreground">내용과 출처는 이어진 슬라이드에 함께 적용됩니다.</p>
						{/if}
					</div>
					{#if linkedDesigns}
						<label class="flex min-h-7 items-center gap-2 text-2xs">
							<input type="checkbox" disabled={!view.writable} checked={view.followDesigns !== false}
								onchange={(event) => actions.followDesigns?.(event.currentTarget.checked)} />
							이 탭에서 다른 디자인 {linkedDesigns}개의 같은 내용도 함께 수정
						</label>
					{/if}
					<SegmentFit {view} {actions} />
					<SceneMigration {view} {actions} {scene} {segment} bind:report={migration} />
					{#if scene && scene.version === segment.sceneVersion}
						{#key scene.id}
							<InspectorFields {context} fields={scene.fields} props={segment.props} example={view.previews[scene.id]} />
						{/key}
					{:else if !scene || scene.version < segment.sceneVersion}
						<p role="status">{scene ? '이 슬라이드는 허브에서 지원하는 판보다 새 판으로 만들어 원래 내용을 유지합니다.' : '컴포넌트를 찾을 수 없어 원래 내용을 유지합니다.'}</p>
					{/if}
					<div class="grid min-w-0 gap-2 border-t pt-3">
						<h3 class="font-semibold">쪽 번호와 출처</h3>
						<InspectorInput {part} at="source" label="출처" placeholder="출처 입력" hideLabel breaks value={segment.source ?? ''}
							change={(source, preview) => submit(part, { kind: 'setFrame', id: segment.id, source: String(source) || null }, preview)} />
						<label class="flex min-h-8 items-center gap-2">
							<input type="checkbox" disabled={!view.writable} checked={segment.pageFrame === false}
								onchange={(event) => {
									issue = submit(part, { kind: 'setFrame', id: segment.id, pageFrame: event.currentTarget.checked ? false : null });
									if (issue) event.currentTarget.checked = segment.pageFrame === false;
								}} />
							이 슬라이드에는 표시하지 않기
						</label>
						{#if !view.deck.pageFrame}<p class="text-2xs text-muted-foreground">덱 설정에서 쪽 번호와 출처를 켤 수 있습니다.</p>{/if}
						{#if issue}<Field.Error>{issue}</Field.Error>{/if}
					</div>
				{/if}
			{/key}
		{/if}
	</div>
</section>

<style>
	.inspector { container-type: inline-size; grid-template-rows: auto minmax(0, 1fr); height: 100%; }
	.inspector:not(:has([aria-invalid='true'])) :global(.error-link) { display: none; }
	/* 잠긴 탭만 접고 읽기 전용 표시와 오류 안내는 남긴다. */
	@media (hover: none) {
		:global([data-editor-stacked]) header.pointing :global([data-slot='toggle-group']) { display: none; }
	}
</style>
