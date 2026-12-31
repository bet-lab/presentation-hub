<script lang="ts" generics="G extends { id: string }, P">
	import { tick, untrack } from 'svelte';
	import { beforeNavigate, goto, refreshAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { navigating, page } from '$app/state';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { currentEditor, type EditorAction, type EntryProps } from './editor-commands.svelte.ts';
	import LostScreen from './LostScreen.svelte';
	import { failureOf, leavingEditor, positionSearch, readPosition, watchEditor, type Position } from './editor-entry.client.ts';

	let { id, workspace, eventsUrl, openEvents, Editor, specimenScenes, screen, unbuilt = null, missing = false }: EntryProps<G, P> = $props();
	const editor = currentEditor();
	const url = $derived(page.shallow?.url ?? page.url);
	let current = $state.raw(untrack(() => screen));
	/** 연 적이 없는 덱이다. 편집하는 동안 덱이 없어져도 편집기와 저장하지 않은 편집을 걷지 않는다 */
	let absent = $state(untrack(() => missing));
	let dirty = $state(false);
	let notice = $state<string | null>(null);
	/** 편집기를 아직 열지 못한 동안에만 보인다. 빌드가 끝나면 감시가 화면 자료를 받아 편집기를 연다 */
	let failure = $derived(unbuilt && failureOf(unbuilt));
	let connected = $state(true);
	const SHOWN_ERRORS = 3;
	let retry = $state(0);
	let serial = 0;
	let command = $state.raw<{ name: EditorAction; serial: number } | null>(null);
	const changes = $state({ decks: 0, reconnected: 0, library: 0 });
	/** 알림이 마지막으로 전한 이 덱 파일의 태그. 같은 태그가 다시 와도 새 알림이다 */
	let saved = $state.raw<{ tag: string | null } | null>(null);

	beforeNavigate((navigation) => {
		if (leavingEditor(dirty, navigation) && !window.confirm('저장하지 않은 변경이 있습니다. 편집 화면을 떠날까요?')) navigation.cancel();
	});

	$effect.pre(() => {
		if (screen) current = screen;
	});
	$effect.pre(() => {
		if (!missing) absent = false;
	});

	/** 다른 화면이 넣으라고 보낸 장면은 한 번만 넘긴다. 화면을 떠나는 중이면 주소를 고칠 수 없으므로 넘기지 않는다. */
	let taken = $state(false);
	/** 보낸 주소에 구간이 없으면 덱의 끝에 넣는다. 편집기는 열리면서 첫 구간을 주소에 적으므로 처음 온 주소로 정한다 */
	const atEnd = untrack(() => !readPosition(url.search));
	const leaving = $derived(!!navigating.to && navigating.to.url.pathname !== url.pathname);
	const requested = $derived(url.searchParams.get('template'));
	// 견본의 주소에 장면이나 애셋이 함께 붙어도 자동으로 넣는 길로 보내지 않는다.
	const scene = $derived(requested === null ? url.searchParams.get('scene') : null);
	const template = $derived(requested !== null && !taken && !leaving ? {
		scene: specimenScenes?.includes(requested) && url.searchParams.getAll('template').length === 1 &&
			!url.searchParams.has('scene') && !url.searchParams.has('asset') ? requested : null,
		taken: take, cancel: () => { if (page.state.opened) history.back(); else take(); }
	} : undefined);
	const asset = $derived(url.searchParams.get('asset') ?? undefined);
	const arrival = $derived(scene && !taken && !leaving ? { scene, asset, atEnd, taken: take } : undefined);
	function take() {
		taken = true;
		select(last ?? readPosition(url.search));
	}

	const ready = $derived(current !== null && !absent);
	$effect(() => {
		if (ready) return editor.attach((name) => { command = { name, serial: ++serial }; }, () => dirty);
	});

	$effect(() => {
		void retry;
		return watchEditor({
			// 덱이 바뀌면 이 부품이 새로 선다. 여기서 id를 지켜보면 화면 자료를 다시 받을 때마다 같은 덱의 구독을 끊고 새로 연다.
			id: untrack(() => id), source: openEvents(eventsUrl), browser: window,
			known: () => current?.generation.id,
			refresh: async () => { await refreshAll(); await tick(); },
			changed: (kind) => {
				changes[kind]++;
				// 지운 덱을 되돌리거나 같은 id로 새로 만들면 편집기를 연다
				if (absent && kind === 'decks') void refreshAll();
			},
			saved: (tag) => {
				saved = { tag };
				if (absent) void refreshAll();
			},
			unbuilt: (reason) => { failure = reason; },
			connected: (on) => { connected = on; },
			failed: (message) => { notice = message; }
		});
	});

	/** 화면 자료를 새로 받는다. 구간을 고르는 이동과 겹치면 응답이 버려지므로 받을 때까지 몇 번 다시 청한다. */
	async function reread() {
		const before = screen;
		for (let tries = 0; tries < 4; tries++) {
			await refreshAll();
			await tick();
			if (screen !== before) return;
		}
		throw new Error('화면 자료를 새로 받지 못했다');
	}

	/** 감시가 닫힌 작업 공간은 세대를 먼저 열고 다시 구독한다. 편집 중인 덱은 유지한다. */
	async function reopen() {
		notice = null;
		try {
			await refreshAll();
			changes.reconnected++;
			changes.library++;
			retry++;
		} catch {
			notice = '슬라이드를 다시 불러오지 못했습니다.';
		}
	}

	/** 편집기가 마지막으로 알린 자리. 주소를 고치는 이동은 늦게 끝날 수 있다 */
	let last: Position | null = null;
	function select(position: Position | null) {
		last = position;
		if (leaving) return;
		const search = positionSearch(url, position, taken);
		if (search === null) return;
		const options = { reset: false, shallow: true, replace: true, state: page.state };
		void goto(workspace === undefined
			? resolve(`/(hub)/(live)/decks/[id]/edit${search}`, { id })
			: resolve(`/(hub)/w/[name]/decks/[id]/edit${search}`, { name: workspace, id }), options);
	}
</script>

{#if !notice && !current && !absent && (failure || !connected)}
	{#if !connected}
		<p class="border-b px-page py-2 text-balance" role="status">연결이 끊겼습니다. 다시 연결되면 슬라이드를 불러옵니다.</p>
	{:else if failure && 'retrying' in failure}
		<p class="border-b px-page py-2 text-balance" role="status">
			{failure.retrying} 허브가 다시 시도하고 있습니다. 준비되면 화면이 저절로 열립니다.
		</p>
	{:else if failure}
		<div class="grid gap-1 border-b px-page py-2 wrap-anywhere" role="alert">
			<p class="text-balance">오류가 있어 슬라이드를 준비하지 못했습니다. 오류를 고치면 화면이 저절로 열립니다.</p>
			{#if failure.errors.length}
				<ul class="grid gap-1">
					{#each failure.errors.slice(0, SHOWN_ERRORS) as error, i (i)}
						<li><pre class="font-mono text-2xs whitespace-pre-wrap">{error.scene ? `${error.scene}: ` : ''}{error.message}</pre></li>
					{/each}
				</ul>
			{/if}
			{#if failure.errors.length > SHOWN_ERRORS}
				<p class="text-2xs text-muted-foreground">그 밖의 오류 {failure.errors.length - SHOWN_ERRORS}건</p>
			{/if}
		</div>
	{/if}
{:else if notice || (!current && !absent)}
	<div class="flex items-center gap-2 border-b px-page py-2" role="alert">
		{notice ?? '편집할 슬라이드를 불러오지 못했습니다.'}
		<Button variant="outline" class="touch-target" onclick={reopen}>다시 연결</Button>
	</div>
{/if}
{#if absent}
	<LostScreen deck />
{:else if current}
	<Editor {id} {workspace} asset={scene || template ? undefined : asset} {arrival} {template} {...current}
		position={readPosition(url.search)} onposition={select} ondirty={(value) => dirty = value}
		{reread} {command} {saved} {...changes} />
{/if}
