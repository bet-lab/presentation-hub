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
	<!-- 항목마다 왼쪽에 선을 긋고, 줄마다 맨 앞의 선은 상자 밖으로 밀어 가린다 -->
	<div class="mb-2 overflow-hidden">
		<dl class="-ml-[calc(var(--spacing)*2+1px)] flex flex-wrap gap-y-1 text-2xs text-muted-foreground" data-layout-facts>
			{#each facts as [label, name] (name)}
				{@const text = textOf(spec, name)}
				{@const differs = other !== null && textOf(other, name) !== text}
				<div class="flex gap-1 border-l border-input px-2 leading-none">
					<dt>{label}</dt>
					<dd class={['tabular-nums', differs && 'font-semibold text-foreground']} data-differs={differs ? name : undefined}>{text}</dd>
				</div>
			{/each}
		</dl>
	</div>
{/if}
