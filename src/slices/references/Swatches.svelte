<!-- 색은 이름과 값을 붙인 견본으로 보인다. 견본만으로는 읽을 수 없으므로 값도 글로 둔다. -->
<script lang="ts">
	let { colors }: { colors: { color: string; role?: string }[] } = $props();
</script>

<ul class="grid grid-cols-[repeat(auto-fill,minmax(4.25rem,1fr))] gap-2">
	{#each colors as { color, role }, index (index)}
		<li data-swatch class="min-w-0 text-2xs">
			<span class="mb-1 block h-8 border border-border" style:background-color={color}></span>
			{#if role}<span class="block text-muted-foreground">{role}</span>{/if}
			<span class="block tabular-nums">{color}</span>
		</li>
	{/each}
</ul>
