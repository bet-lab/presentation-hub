<script lang="ts" generics="G extends { id: string }, P">
	import { tick, untrack } from 'svelte';
	import { beforeNavigate, goto, refreshAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { navigating, page } from '$app/state';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { currentEditor, type EditorAction, type EntryProps } from './editor-commands.svelte.ts';
	import LostScreen from './LostScreen.svelte';
	import { leavingEditor, positionSearch, readPosition, watchEditor, type Position } from './editor-entry.client.ts';

	let { id, workspace, eventsUrl, openEvents, Editor, screen, missing = false }: EntryProps<G, P> = $props();
	const editor = currentEditor();
	const url = $derived(page.shallow?.url ?? page.url);
	let current = $state.raw(untrack(() => screen));
	/** 연 적이 없는 덱이다. 편집하는 동안 덱이 없어져도 편집기와 저장하지 않은 편집을 걷지 않는다 */
	let absent = $state(untrack(() => missing));
	let dirty = $state(false);
	let notice = $state<string | null>(null);
	let retry = $state(0);
	let serial = 0;
	let command = $state.raw<{ name: EditorAction; serial: number } | null>(null);
	const changes = $state({ decks: 0, reconnected: 0, library: 0 });

	beforeNavigate((navigation) => {
		if (leavingEditor(dirty, navigation) && !window.confirm('저장하지 않은 변경이 있습니다. 편집 화면을 떠날까요?')) navigation.cancel();
	});

	$effect.pre(() => {
		if (screen) current = screen;
	});
	$effect.pre(() => {
		if (!missing) absent = false;
	});

	const ready = $derived(current !== null && !absent);
	$effect(() => {
		if (ready) return editor.attach((name) => { command = { name, serial: ++serial }; }, () => dirty);
	});

	$effect(() => {
		void retry;
		return watchEditor({
			source: openEvents(eventsUrl), browser: window,
			known: () => current?.generation.id,
			refresh: async () => { await refreshAll(); await tick(); },
			changed: (kind) => {
				changes[kind]++;
				// 지운 덱을 되돌리거나 같은 id로 새로 만들면 편집기를 연다
				if (absent && kind === 'decks') void refreshAll();
			},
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
			notice = '장면을 다시 불러오지 못했습니다.';
		}
	}

	function select(position: Position | null) {
		if (navigating.to && navigating.to.url.pathname !== url.pathname) return;
		const search = positionSearch(url, position);
		if (search === null) return;
		const options = { reset: false, shallow: true, replace: true, state: page.state };
		void goto(workspace === undefined
			? resolve(`/(hub)/(live)/decks/[id]/edit${search}`, { id })
			: resolve(`/(hub)/w/[name]/decks/[id]/edit${search}`, { name: workspace, id }), options);
	}
</script>

{#if notice || !current}
	<div class="flex items-center gap-2 border-b px-page py-2" role="alert">
		{notice ?? '편집할 장면을 불러오지 못했습니다.'}
		<Button variant="outline" onclick={reopen}>다시 연결</Button>
	</div>
{/if}
{#if absent}
	<LostScreen deck />
{:else if current}
	<Editor {id} {workspace} asset={url.searchParams.get('asset') ?? undefined} {...current}
		position={readPosition(url.search)} onposition={select} ondirty={(value) => dirty = value}
		{reread} {command} {...changes} />
{/if}
