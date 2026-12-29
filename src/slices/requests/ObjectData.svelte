<script lang="ts">
	import { codeName } from './object.values.ts';
	import type { ObjectJson } from './request.wire.ts';

	/** 요청이 가리키는 물체의 자료와 그것을 그린 코드의 줄. 자료는 장면이 붙인 이름과 값을 그대로 보인다 */
	let { object }: { object: ObjectJson } = $props();
	const { data = {}, code, from } = $derived(object);
</script>

{#snippet row(name: string, value: string)}
	<dt class="text-muted-foreground">{name}</dt>
	<dd class="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere] tabular-nums">{value}</dd>
{/snippet}

{#if code || from || Object.keys(data).length > 0}
	<dl class="grid grid-cols-[fit-content(35%)_minmax(0,1fr)] wrap-anywhere gap-x-3 gap-y-0.5 text-2xs" data-pin-object-data>
		{#each Object.entries(data) as [name, value] (name)}{@render row(name === 'text' ? '글' : name, value)}{/each}
		{#if from}{@render row('원본', 'props' + from)}{/if}
		{#if code}
			{@render row('코드', codeName(code))}
			{#each code.by ?? [] as line, i (i)}{@render row('호출', codeName(line))}{/each}
		{/if}
	</dl>
{/if}
