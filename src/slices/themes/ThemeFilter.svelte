<!-- 지원 언어와 상태로 비교 목록을 줄인다. 고른 값은 주소에 있다. 비교하는 덱이 쓰는 테마는 조건에 맞지 않아도 남는다. 휴대폰에서는 첫 견본이 첫 화면에 들도록 단추로 접어 둔다. -->
<script lang="ts">
	import { untrack } from 'svelte';
	import NativeSelect from '$hub-ui/parts/NativeSelect.svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { statuses } from './comparison.client.ts';
	import { UNKNOWN_LANGUAGE } from './theme-language.wire.ts';

	let { language, status, empty, update }: {
		language: string; status: string;
		/** 조건에 맞는 테마가 없다 */
		empty: boolean;
		update: (patch: { language?: string; status?: string }) => void;
	} = $props();

	const id = $props.id();
	/** 걸어 둔 조건의 수. 접어도 단추에 남는다 */
	const count = $derived([language, status].filter(Boolean).length);
	let open = $state(untrack(() => count > 0));
</script>

<Button variant="outline" class="sm:hidden [@media(hover:none)]:min-h-11" aria-expanded={open} aria-controls={id}
	onclick={() => { open = !open; }}>거르기{count ? ' ' + count : ''}</Button>
<div {id} class={['flex w-full flex-wrap items-center gap-x-3 gap-y-2', !open && 'max-sm:hidden']} role="group" aria-label="테마 거르기" data-theme-filter>
	<label class="max-sm:flex-1">지원 언어
		<NativeSelect aria-label="지원 언어로 거르기" class="w-36 max-sm:w-auto max-sm:flex-1" value={language} onchange={(e) => update({ language: e.currentTarget.value })}>
			<option value="">전체</option>
			<option value="ko">한국어</option>
			<option value="en">영어</option>
			<option value="both">한국어·영어 모두</option>
			<option value="unknown">{UNKNOWN_LANGUAGE}</option>
		</NativeSelect>
	</label>
	<label class="flex-1">상태
		<NativeSelect aria-label="상태로 거르기" class="flex-1" value={status} onchange={(e) => update({ status: e.currentTarget.value })}>
			<option value="">전체</option>
			{#each Object.entries(statuses) as [id, name] (id)}<option value={id}>{name}</option>{/each}
		</NativeSelect>
	</label>
	{#if empty}<p role="status" class="w-full text-xs text-muted-foreground">조건에 맞는 테마가 없습니다.</p>{/if}
</div>

<style>
	label { display: flex; align-items: center; gap: 0.5rem; font-weight: 500; white-space: nowrap; }
</style>
