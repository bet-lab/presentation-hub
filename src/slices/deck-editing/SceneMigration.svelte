<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import * as Dialog from '$hub-ui/parts/dialog/index.ts';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import type { EditorPart, EditorView } from './editor.client.ts';
	import type { DeckJson, SegmentJson } from './format.wire.ts';
	import { sameSelection } from './inspector.client.ts';
	import { olderScenes, planMigration, type MigrationReport } from './migrate-scenes.client.ts';
	import type { SceneMetaJson } from './ports.ts';

	let { view, actions, scene, segment }: EditorPart & { scene?: SceneMetaJson; segment: SegmentJson } = $props();
	const older = $derived(scene && scene.version > segment.sceneVersion);
	const targets = $derived(older ? olderScenes(view.deck, view.generation.sceneMetas) : []);
	let confirming = $state.raw<EditorView | null>(null);
	let pending = $state(false);
	let report = $state.raw<(MigrationReport & { deck: DeckJson }) | null>(null);
	let origin = $state<HTMLButtonElement | null>(null);
	let notice = $state<HTMLElement>();
	let closed = false;
	onDestroy(() => { closed = true; });
	const touch = '[@media(hover:none)]:min-h-11';
	const stale = '슬라이드가 바뀌었습니다. 내용을 확인하고 다시 시도하세요.';

	async function move(batch?: EditorView) {
		if (pending) return;
		const start = batch ?? view;
		const chosen = batch ? targets : targets.filter(({ segment: id }) => id === segment.id);
		confirming = null;
		report = null;
		const current = () => !closed && start.deck === actions.current().deck && sameSelection(start, actions.current());
		if (!current() || !chosen.length) return actions.notify(stale);
		pending = true;
		try {
			const reply = await actions.migrate?.(start.deck, chosen.map((row) => row.segment));
			if (closed) return;
			if (!current()) return actions.notify(stale);
			const plan = planMigration(start.deck, start.generation.sceneMetas, chosen, reply);
			if (!plan || (plan.moved.length && !actions.commit(plan.op))) {
				report = { deck: start.deck, moved: [], failed: ['옮긴 내용을 적용할 수 없습니다. 슬라이드를 다시 확인하세요.'] };
			} else if (plan.failed.length) {
				report = { deck: actions.current().deck, moved: plan.moved, failed: plan.failed };
			} else actions.notify(plan.moved.length + '장을 새 판으로 옮겼습니다.');
		} catch {
			if (!closed) report = { deck: start.deck, moved: [], failed: ['무대와 연결하지 못했습니다. 다시 시도하세요.'] };
		} finally {
			pending = false;
			await tick();
			notice?.focus();
		}
	}
</script>

{#if report && report.deck === view.deck}
	<div role="alert" tabindex="-1" bind:this={notice} data-migration-result class="grid gap-2 rounded-md border bg-background p-3 break-keep wrap-anywhere">
		{#if report.moved.length}
			<div><p class="font-semibold">새 판으로 옮겼습니다</p>
				{#each report.moved as name (name)}<p>{name}</p>{/each}
			</div>
		{/if}
		<div><p class="font-semibold text-destructive">원래 내용을 유지했습니다</p>
			{#each report.failed as reason (reason)}<p>{reason}</p>{/each}
		</div>
	</div>
{/if}
{#if older && scene}
	<div class="grid gap-2 break-keep" data-migrate aria-busy={pending}>
		<p role="status">이 슬라이드는 {scene.name}의 이전 판으로 만들었습니다. 새 판으로 옮기면 내용을 편집하고 HTML이나 ZIP으로 내보낼 수 있습니다.</p>
		{#if !view.readOnly}
			<Button class={touch} disabled={!view.writable || pending} onclick={() => move()}>{pending ? '옮기는 중…' : '새 판으로 옮기기'}</Button>
			{#if targets.length > 1}
				<Button bind:ref={origin} variant="outline" class={touch} disabled={!view.writable || pending}
					onclick={() => { confirming = view; }}>이전 판 {targets.length}장 모두 옮기기</Button>
			{/if}
		{/if}
	</div>
	<Dialog.Root open={confirming !== null} onOpenChange={(open) => { if (!open) confirming = null; }}>
		<Dialog.Content closable={false} class="max-h-[90dvh] overflow-y-auto sm:max-w-md"
			onCloseAutoFocus={(event) => { event.preventDefault(); (notice ?? origin)?.focus(); }}>
			<Dialog.Header>
				<Dialog.Title>슬라이드 {targets.length}장을 새 판으로 옮길까요?</Dialog.Title>
				<Dialog.Description>지금 쓰는 버전만 옮깁니다. 옮긴 슬라이드는 한 번에 되돌릴 수 있습니다.</Dialog.Description>
			</Dialog.Header>
			<ul class="grid max-h-[35dvh] gap-1 overflow-y-auto text-sm wrap-anywhere">
				{#each targets as target (target.segment)}<li>{target.label}</li>{/each}
			</ul>
			<Dialog.Footer>
				<Button variant="outline" class={touch} onclick={() => { confirming = null; }}>취소</Button>
				<Button class={touch} disabled={!view.writable || confirming?.deck !== view.deck}
					onclick={() => confirming && move(confirming)}>{targets.length}장 옮기기</Button>
			</Dialog.Footer>
		</Dialog.Content>
	</Dialog.Root>
{/if}
