<!-- 나란히 볼 때 테마가 정한 배치 값. 상대 테마와 다른 값은 짙게 적는다. -->
<script lang="ts">
	import { alignText, specText, type SpecName, type ThemeSpec } from './theme-spec.client.ts';

	let { spec, other }: { spec: ThemeSpec | null; other: ThemeSpec | null } = $props();
	const facts: readonly (readonly [string, SpecName])[] = [
		['좌우 여백', '--layout-margin-left'], ['위 여백', '--layout-margin-top'], ['제목 위치', '--layout-title-top'],
		['제목 맞춤', '--layout-title-align'], ['제목 아래', '--layout-title-gap'], ['단 간격', '--layout-column-gap']
	];
	const textOf = (from: ThemeSpec, name: SpecName) => {
		if (name === '--layout-title-align') return alignText(from.value(name));
		const text = specText(from.value(name));
		if (name === '--layout-title-top') return '위에서 ' + text;
		const right = name === '--layout-margin-left' ? specText(from.value('--layout-margin-right')) : text;
		return right === text ? text : `${text} / ${right}`;
	};
</script>

{#if spec}
	<dl class="mb-2 flex flex-wrap gap-x-4 gap-y-0.5 text-2xs text-muted-foreground" data-layout-facts>
		{#each facts as [label, name] (name)}
			{@const text = textOf(spec, name)}
			{@const differs = other !== null && textOf(other, name) !== text}
			<div class="flex gap-1.5">
				<dt>{label}</dt>
				<dd class={['tabular-nums', differs && 'font-semibold text-foreground']} data-differs={differs ? name : undefined}>{text}</dd>
			</div>
		{/each}
	</dl>
{/if}
