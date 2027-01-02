<!-- 저장이 어디까지 왔는지 알리는 자리. 편집 화면과 버전 고르기 화면이 함께 쓴다. -->
<script lang="ts">
	import { AlertTriangle, Check, Eye, LoaderCircle, PenLine } from '@lucide/svelte';
	import type { EditorSnapshot } from './editor-session.client.ts';

	let { snapshot, offline }: { snapshot: EditorSnapshot; offline: boolean } = $props();
	const save = $derived(snapshot.save);
	let delayed = $state(false);
	$effect(() => {
		delayed = false;
		if (label !== '저장 중') return;
		const timer = setTimeout(() => delayed = true, 2500);
		return () => clearTimeout(timer);
	});
	/** 칸을 떠나지 않은 글이 있으면 앞의 저장이 끝났어도 저장됐다고 하지 않는다. */
	const label = $derived(offline && save.pending > 0 ? '저장 못 함' : save.gathering ? '편집 중' : save.label === '저장됨' && snapshot.drafting ? '입력 중' : save.label);
</script>

{#if save.readOnly}
	<span class="shrink-0 text-2xs text-muted-foreground" title={snapshot.view?.workspace ? '실험 관리에서 현재 편집 권한을 확인하세요.' : undefined}>덱 읽기 전용</span>
{/if}
<div id="editor-save-status" role="status" tabindex="-1" data-save-status data-pending={save.pending}
	class="ml-1 flex shrink-0 items-center gap-2 rounded-md border px-2 py-1 font-semibold focus-visible:ring-2"
	title={save.gathering ? '편집을 잠시 멈추면 자동으로 저장합니다' : label === '저장 중' && save.writable ? '저장하는 동안에도 계속 편집할 수 있습니다' : undefined}
	class:text-warning={label === '저장 못 함'}>
	{#if label === '저장 중'}
		<LoaderCircle class="size-4 motion-safe:animate-spin" aria-hidden="true" />
	{:else if label === '저장 못 함'}
		<AlertTriangle class="size-4" aria-hidden="true" />
	{:else if label === '둘러보는 중'}
		<Eye class="size-4" aria-hidden="true" />
	{:else if label === '입력 중' || label === '편집 중'}
		<PenLine class="size-4" aria-hidden="true" />
	{:else}
		<Check class="size-4" aria-hidden="true" />
	{/if}
	<span>{label}</span>
	<!-- 두 줄이어도 상자의 높이는 그대로다. 안내가 붙을 때 머리줄 아래가 밀리지 않는다. -->
	{#if delayed}<span class="-my-1 text-2xs leading-3">{snapshot.view?.workspace ? '실험' : '라이브'} · {save.pending}건<br />완료 후 닫으세요</span>{/if}
</div>
