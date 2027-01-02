<script lang="ts">
	import NativeSelect from '$hub-ui/parts/NativeSelect.svelte';
	import { handoutSizes, type HandoutJson } from './handout.wire.ts';
	import type { ScriptJson } from './script.wire.ts';

	let { options = $bindable(), clear }: { options: HandoutJson | ScriptJson; clear(): void } = $props();
</script>

<div class={['grid min-w-0 gap-x-3 gap-y-1', 'mode' in options ? 'grid-cols-[auto_1fr] max-[380px]:grid-cols-1' : 'grid-cols-2']}>
	<label class="grid min-w-0 grid-cols-[auto_1fr] items-center gap-2 font-medium">용지
		<NativeSelect bind:value={options.paper} onchange={clear}>
			<option>A4</option>
			<option>Letter</option>
		</NativeSelect>
	</label>
	{#if 'mode' in options}
		<label class="grid min-w-0 grid-cols-[auto_1fr] items-center gap-2 font-medium">노트 범위
			<NativeSelect bind:value={options.notes} onchange={clear}>
				<option value="all">모든 슬라이드</option>
				<option value="noted">노트 있는 슬라이드만</option>
			</NativeSelect>
		</label>
	{:else}
		<label class="grid min-w-0 grid-cols-[auto_1fr] items-center gap-2 font-medium">한 쪽에
			<NativeSelect bind:value={options.perPage} onchange={clear}>
				{#each handoutSizes as size (size)}<option value={size}>{size}장</option>{/each}
			</NativeSelect>
		</label>
		<label class="col-span-2 flex min-h-8 cursor-pointer items-center gap-2 [@media(hover:none)]:min-h-11">
			<input type="checkbox" class="accent-selected" bind:checked={options.ruled} onchange={clear} />필기 여백
		</label>
	{/if}
</div>
