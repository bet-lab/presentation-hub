<!-- 견본의 비교 설정과 글은 여기 남긴다. 편집기가 덱을 읽고 그 덱에서 쓸 템플릿을 다시 확인한다. -->
<script lang="ts">
	import { goto, snapshot } from '$app/navigation';
	import { resolve } from '$app/paths';
	import * as Dialog from '$hub-ui/parts/dialog/index.ts';
	import NativeSelect from '$hub-ui/parts/NativeSelect.svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { deckOptionLabel } from './positions.client.ts';
	import type { SpecimenLayout } from './specimen-layouts.values.ts';

	let { layout, workspace, decks, duplicateDecks, writable, deckError }: {
		layout: SpecimenLayout;
		workspace: string | null;
		decks: readonly { id: string; title: string }[];
		duplicateDecks: ReadonlySet<string>;
		writable: boolean;
		deckError: boolean;
	} = $props();
	let open = $state(false);
	let trigger = $state<HTMLElement | null>(null);
	// 편집기에서 돌아올 때는 견본과 판정 줄이 차례로 나타나야 원래 높이까지 내릴 수 있다.
	let restore = $state<number | null>(null);
	let restored = false;
	snapshot({
		id: 'specimen-insert',
		// 돌아와 초점을 되돌려 둔 채 다시 앞으로 갔다 와도 같은 자리로 온다
		capture: () => open || (trigger && document.activeElement === trigger) ? window.scrollY : null,
		restore: (y) => { restore = y; }
	});
	// 덱 목록이 늦게 오는 동안 사람이 먼저 누르거나 내리면 그 자리를 지킨다
	const giveUp = (): void => { if (restore !== null) restored = true; };
	$effect(() => {
		const y = restore;
		// 덱 목록이 늦게 와도 단추를 기다린다. 비교용 구성을 지나 단추가 다시 생겼을 때는 건드리지 않는다.
		if (restored || y === null || !trigger) return;
		restored = true;
		trigger.focus({ preventScroll: true });
		let last = window.scrollY;
		const resize = new ResizeObserver(() => {
			if (window.scrollY !== last) return resize.disconnect();
			window.scrollTo(0, y);
			last = window.scrollY;
			if (Math.abs(last - y) < 1) resize.disconnect();
		});
		resize.observe(document.body);
		return () => resize.disconnect();
	});
	let target = $state('');
	const blocked = $derived(!layout.scene ? '직접 배치한 비교용 구성이라 템플릿으로 추가할 수 없습니다.' :
		!writable ? '읽기 전용 공간에서는 슬라이드를 추가할 수 없습니다.' :
		deckError ? '덱 목록을 읽지 못해 추가할 수 없습니다.' : !decks.length ? '슬라이드를 추가할 덱이 없습니다.' : '');
	const chosen = $derived(decks.find(({ id }) => id === target));

	function preview() {
		if (blocked || !chosen || !layout.scene) return;
		const search = `?template=${encodeURIComponent(layout.scene)}` as const;
		const id = chosen.id;
		void goto(workspace === null ? resolve(`/(hub)/(live)/decks/[id]/edit${search}`, { id }) :
			resolve(`/(hub)/w/[name]/decks/[id]/edit${search}`, { id, name: workspace }), { state: { opened: true }, persistState: true });
	}
</script>

<svelte:window onpointerdowncapture={giveUp} onkeydowncapture={giveUp} onwheelcapture={giveUp} />

{#if blocked}
	<p class="text-2xs text-muted-foreground break-keep">{blocked}</p>
{:else}
	<Dialog.Root bind:open>
		<Dialog.Trigger>
			{#snippet child({ props })}
				<Button {...props} bind:ref={trigger} variant="outline" class="max-sm:grow [@media(hover:none)]:min-h-11">슬라이드 추가</Button>
			{/snippet}
		</Dialog.Trigger>
		<Dialog.Content closable={false}>
			<Dialog.Header>
				<Dialog.Title>슬라이드 추가</Dialog.Title>
				<Dialog.Description>‘{layout.template}’ 템플릿을 넣을 덱을 고르세요. 덱의 테마는 그대로 유지됩니다.</Dialog.Description>
			</Dialog.Header>
			<label class="grid min-w-0 gap-1.5 font-medium">대상 덱
				<NativeSelect aria-label="대상 덱" bind:value={target} class="w-full bg-background">
					<option value="">덱 선택</option>
					{#each decks as deck (deck.id)}
						<option value={deck.id}>{deckOptionLabel(deck, duplicateDecks)}</option>
					{/each}
				</NativeSelect>
			</label>
			<Dialog.Footer>
				<Button variant="outline" onclick={() => open = false}>취소</Button>
				<Button disabled={!chosen} onclick={preview}>미리보기</Button>
			</Dialog.Footer>
		</Dialog.Content>
	</Dialog.Root>
{/if}
