<script lang="ts">
	import { codeName } from './object.values.ts';
	import type { ObjectJson } from './request.wire.ts';

	/** 요청이 가리키는 물체의 자료와 그것을 그린 코드의 줄. 자료는 장면이 붙인 이름과 값을 그대로 보인다 */
	let { object }: { object: ObjectJson } = $props();
	const { data = {}, code } = $derived(object);
</script>

{#snippet row(name: string, value: string)}
	<dt class="text-muted-foreground">{name}</dt>
	<dd class="line-clamp-3 [overflow-wrap:anywhere] tabular-nums">{value}</dd>
{/snippet}

{#if code || Object.keys(data).length > 0}
	<dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-2xs" data-pin-object-data>
		{#each Object.entries(data) as [name, value] (name)}{@render row(name === 'text' ? '글' : name, value)}{/each}
		{#if code}{@render row('코드', codeName(code))}{/if}
	</dl>
{/if}
