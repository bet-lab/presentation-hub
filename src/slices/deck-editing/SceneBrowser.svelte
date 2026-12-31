<!--
	「슬라이드 추가」. 허브의 기본 장면인 템플릿과, 모든 덱에서 이미 만든 슬라이드를 한 검색어로 찾아 지금 덱에 넣는다. 만든 슬라이드는 그
	덱의 글과 그림, 멈춤 지점, 노트가 그대로 들어온다. close가 있으면 목록 위에 뜬 창이라 칸을 끌어 놓을 수 있고, 없으면 빈 덱의 무대다.
-->
<script lang="ts" module>
	type Tab = 'template' | 'made';
	/** 이 탭에서 마지막으로 고른 묶음. 닫았다 열어도 그대로다 */
	let last: Tab = 'template';
</script>

<script lang="ts">
	import { untrack, type Snippet } from 'svelte';
	import type { HTMLButtonAttributes } from 'svelte/elements';
	import X from '@lucide/svelte/icons/x';
	import { resolve } from '$app/paths';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Input } from '$hub-ui/ui/input/index.ts';
	import * as ToggleGroup from '$hub-ui/ui/toggle-group/index.ts';
	import Choice from './Choice.svelte';
	import DragChoice from './DragChoice.svelte';
	import { editorPins } from './editor-pins.svelte.ts';
	import { showReshaped } from './editor-tab.svelte.ts';
	import type { EditorPart } from './editor.client.ts';
	import MadeCell from './MadeCell.svelte';
	import { cellAfter, goToCell, sceneShot, templatesIn } from './scene-choice.client.ts';
	import SceneCell from './SceneCell.svelte';
	import { membershipAt, slideSection } from './sections.client.ts';
	import { afterSelection, insertScene, matchesSearch, watchInsert } from './segment-list.client.ts';
	import { findSlides, slidesOf, type Slide } from './slide-find.client.ts';
	import { insertsDone, insertSlide } from './slide-insert.client.ts';
	import { createSlideSource } from './slide-source.svelte.ts';
	import { slideShot } from './slide-view.client.ts';
	import { showLanguage, themeLanguages } from './theme-languages.svelte.ts';

	let { view, actions, close, inserted, several }: EditorPart & {
		close?(): void;
		inserted?(): void;
		/** 다른 덱의 슬라이드를 여러 장 골라 넣는 창을 연다 */
		several(from: HTMLElement): void;
	} = $props();
	const heading = $props.id();
	const { openEvents } = editorPins();
	const languages = themeLanguages();
	const source = createSlideSource(() => {
		const { workspace: name } = view;
		return name === undefined ? { list: resolve('/slides.json'), events: resolve('/events'), openEvents } :
			{ workspace: name, list: resolve('/w/[name]/slides.json', { name }), events: resolve('/w/[name]/events', { name }), openEvents };
	});
	let search = $state<HTMLInputElement | null>(null);
	let panel = $state<HTMLElement>();
	let grid = $state<HTMLUListElement>();
	let filter = $state('');
	let tab = $state<Tab>(last);
	/** 원본 덱을 읽거나 앞의 것을 기다리는 만든 슬라이드 */
	let adding = $state<string[]>([]);
	/** 방향키로 온 칸. Tab은 칸마다 서지 않고 여기 하나에만 선다 */
	let stood = $state<string | null>(null);

	const scenes = $derived(templatesIn(view));
	const templates = $derived(scenes.filter(({ id, name }) => matchesSearch(filter, name, id)));
	/** 지금 덱의 것은 뒤에 놓는다. 다른 덱에서 가져올 것을 찾는 자리다 */
	const slides = $derived.by(() => {
		const all = source.list ? slidesOf(source.list) : [];
		return [...all.filter(({ deck }) => deck.id !== view.deck.id), ...all.filter(({ deck }) => deck.id === view.deck.id)];
	});
	const made = $derived(findSlides(slides, { query: filter, from: null, order: 'recent' }));
	const keys = $derived(tab === 'template' ? templates.map(({ id }) => id) : made.map(({ slide }) => slide.key));
	const stop = $derived(keys.find((key) => key === stood) ?? keys[0]);
	const disabled = $derived(!view.writable);

	$effect(() => untrack(source.follow));

	export function focusSearch() {
		search?.focus();
	}

	/** 지금 목록에 있는 만든 슬라이드. 집거나 누른 때의 모습으로 reuse에 넘긴다 */
	export function slideAt(key: string): Slide | undefined {
		return slides.find((item) => item.key === key);
	}

	/** 만든 슬라이드를 at 차례에, 없으면 고른 슬라이드 뒤에 넣는다. 넣었으면 놓인 차례, 아니면 null이다. 넣고 있는 것을 같은 자리에 또 누른 것은 insertSlide가 한 번으로 친다 */
	export async function reuse(slide: Slide, at?: number): Promise<number | null> {
		adding.push(slide.key);
		const since = watchInsert(() => close && panel ? tab + ' ' + filter : undefined);
		const done = await insertSlide({ actions }, slide, at, fetch, since);
		adding.splice(adding.indexOf(slide.key), 1);
		if (!done.ok) {
			const { message } = done;
			// 뒤에 넣은 슬라이드가 안내를 지우므로 기다리던 것을 다 넣은 뒤에 알린다
			if (message) void insertsDone(actions).then(() => actions.notify(message));
			// 알림이 끊긴 동안 바뀌었으면 목록이 스스로 새로워지지 않는다
			void source.load();
			return null;
		}
		if (done.ratio) showReshaped(actions, done.ratio.ids, done.ratio.canvas);
		if (slide.deck.id !== view.deck.id) void showLanguage(languages, actions, slide.deck.language);
		// 읽는 사이 이 목록에서 다른 것을 찾기 시작했으면 닫지 않는다. 그사이 닫혔으면(panel이 없다) 다시 연 목록은 이 목록이 아니다
		if (panel && !since.searching()) inserted?.();
		return done.index;
	}

	function add(key: string) {
		const current = actions.current();
		if (tab === 'made') {
			const slide = slideAt(key);
			if (slide) void reuse(slide);
		} else if (insertScene({ view: current, actions }, key, afterSelection(current))) inserted?.();
	}

	function turn(next: string) {
		if (next !== 'template' && next !== 'made') return;
		tab = last = next;
		grid?.scrollTo({ top: 0 });
	}

	const cells = () => Array.from(grid?.querySelectorAll('button') ?? []);
	const plain = (event: KeyboardEvent) =>
		!(event.isComposing || event.keyCode === 229 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey);

	/** 찾는 말을 적었을 때만 Enter가 첫 결과를 넣는다. 빈 칸에서 누른 Enter로 엉뚱한 슬라이드가 들어가지 않는다. */
	function searchKey(event: KeyboardEvent) {
		if (!plain(event)) return;
		if (event.key === 'ArrowDown' && keys.length) cells()[0]?.focus();
		else if (event.key === 'Enter' && !event.repeat && filter.trim() && keys.length && view.writable) add(keys[0]);
		else return;
		event.preventDefault();
	}

	function cellKey(event: KeyboardEvent, at: number) {
		if (!plain(event)) return;
		const all = cells();
		const next = cellAfter(all, at, event.key);
		if (next === null) return;
		event.preventDefault();
		event.stopPropagation();
		if (next === 'search') search?.focus();
		else goToCell(all[next]);
	}

	/** 어느 묶음의 칸이든 같은 단추 속성 */
	const cell = (key: string, at: number): HTMLButtonAttributes => ({
		disabled, tabindex: key === stop ? 0 : -1, onclick: () => add(key), onkeydown: (event) => cellKey(event, at), onfocus: () => { stood = key; }
	});
</script>

{#snippet place(id: string, button: Snippet<[HTMLButtonAttributes]>)}
	<li class="min-w-0">
		{#if close}<DragChoice {id} {disabled} cell={button} />{:else}{@render button({})}{/if}
	</li>
{/snippet}

<section class="browser min-w-0 bg-background p-3" class:compact={!!close} class:typed={!!filter.trim()} aria-labelledby={heading} data-scene-browser bind:this={panel}>
	<div class="mb-2 flex items-center justify-between gap-2">
		<h2 id={heading} class="font-semibold">슬라이드 추가</h2>
		{#if close}
			<Button variant="ghost" size="icon-sm" class="[@media(hover:none)]:size-11" aria-label="슬라이드 추가 닫기" onclick={close}><X aria-hidden="true" /></Button>
		{/if}
	</div>
	<Input type="search" class="shrink-0" aria-label="추가할 슬라이드 검색" placeholder="글, 노트, 덱, 템플릿 이름" bind:value={filter} bind:ref={search} onkeydown={searchKey} />
	<ToggleGroup.Root type="single" variant="outline" class="mt-2 w-full shrink-0" aria-label="추가할 것" bind:value={() => tab, turn}>
		<Choice value="template">템플릿 <span class="tabular-nums">{templates.length}</span></Choice>
		<Choice value="made">만든 슬라이드 <span class="tabular-nums">{source.list ? made.length : ''}</span></Choice>
	</ToggleGroup.Root>
	{#if tab === 'made'}
		<Button variant="secondary" class="mt-2 w-full shrink-0 [@media(hover:none)]:h-11" {disabled} onclick={(event) => several(event.currentTarget)}>여러 장 고르기</Button>
	{/if}
	{#if view.deck.sections && tab === 'template'}
		<p class="mt-2 shrink-0 text-xs wrap-anywhere text-muted-foreground" data-insert-section>{membershipAt(view.deck, [], afterSelection(view)).text}</p>
	{/if}
	{#if view.readOnly}
		<p class="py-2 text-muted-foreground">읽기 전용 덱입니다.</p>
	{/if}
	<ul class="mt-2" aria-label={tab === 'template' ? '템플릿' : '만든 슬라이드'} data-picture-scroll bind:this={grid}>
		{#if tab === 'template'}
			{#each templates as scene, at (scene.id)}
				{#snippet button(held: HTMLButtonAttributes)}<SceneCell {scene} shot={sceneShot(view, scene.id)} {...held} {...cell(scene.id, at)} />{/snippet}
				{@render place('scene:' + scene.id, button)}
			{:else}
				<li class="col-span-full p-2 text-muted-foreground">{scenes.length ? '검색에 맞는 템플릿이 없습니다.' : '넣을 수 있는 템플릿이 없습니다.'}</li>
			{/each}
		{:else}
			{#each made as found, at (found.slide.key)}
				{#snippet button(held: HTMLButtonAttributes)}
					<MadeCell {found} section={view.deck.sections && slideSection(view.deck, found.slide)} shot={slideShot(found.slide, view.workspace, 384)} query={filter} here={found.places.some(({ deck }) => deck.id === view.deck.id)}
						aria-busy={adding.includes(found.slide.key) || undefined} {...held} {...cell(found.slide.key, at)} />
				{/snippet}
				{@render place('slide:' + found.slide.key, button)}
			{:else}
				<li class="col-span-full p-2 text-muted-foreground">
					{#if source.list}{slides.length ? '검색에 맞는 슬라이드가 없습니다.' : '아직 만든 슬라이드가 없습니다.'}{:else if source.failed}
						슬라이드 목록을 불러오지 못했습니다. <Button variant="link" size="sm" class="h-auto p-0" onclick={() => void source.load()}>다시 불러오기</Button>
					{:else}슬라이드 목록을 불러오는 중입니다.{/if}
				</li>
			{/each}
		{/if}
	</ul>
</section>

<style>
	.browser { container-type: inline-size; width: 100%; max-height: 100%; overflow: auto; }
	/* 칸의 안쪽 여백만큼 밀어 그림의 옆선을 검색 칸에 맞춘다. */
	ul { display: grid; align-content: start; gap: 0.25rem; margin-inline: -0.25rem; grid-template-columns: repeat(auto-fill, minmax(min(9rem, 100%), 1fr)); }
	/* 두 열로 네 줄쯤 보이고 다음 줄이 조금 걸친다. 칸을 끌어 놓을 슬라이드 목록이 아래에 남는다. */
	.browser.compact { display: flex; flex-direction: column; overflow: hidden; padding-bottom: 0; border-bottom: 1px solid var(--border); max-height: 56dvh; }
	.compact ul { min-height: 0; padding-bottom: 0.5rem; overflow-y: auto; overscroll-behavior: contain; grid-template-columns: repeat(2, minmax(0, 1fr)); }
	@container (min-width: 26rem) { .compact ul { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
	/* 휴대폰을 가로로 든 만큼 낮은 창에서는 위의 단추들이 칸의 자리를 다 쓴다. 한 줄은 남기고 묶음 전체를 굴린다. */
	@media (max-height: 30rem) {
		.browser.compact { overflow-y: auto; }
		.compact ul { min-height: 10rem; overscroll-behavior: auto; }
	}
	/* 검색 칸에서 Enter를 누르면 넣을 칸 */
	.typed:has(:global(input:focus)) li:first-child :global(button:not(:disabled)) { background: var(--accent); }
</style>
