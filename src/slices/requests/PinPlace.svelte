<script lang="ts">
	import { pinParts } from './pin.client.ts';
	import type { RequestTargetJson } from './request.wire.ts';

	let { target, name }: { target: RequestTargetJson; name(segment: string): string | undefined } = $props();
	const parts = $derived(pinParts(target, name, 'heading'));
</script>

<!-- 이름이 길면 이름만 줄인다. 멈춤점과 영역은 어느 자리인지 가리는 글이라 늘 남긴다. -->
<p class="flex flex-wrap text-2xs text-muted-foreground" title={parts.join(' · ')} data-pin-target>
	{#if parts.length}
		<span class="flex max-w-full min-w-0"><span class="truncate">{parts[0]}</span><span>&nbsp;·&nbsp;</span></span><span class="line-clamp-2 min-w-0 break-words">{parts[1]}</span>
	{/if}
</p>
