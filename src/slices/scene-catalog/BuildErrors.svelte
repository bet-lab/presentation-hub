<!--
	빌드 거절. 장면 화면의 카드나 무대 위에 둔다. 거절마다 규칙 이름(고정폭)과 장면, 줄바꿈을 지킨 글을 보인다.
	상자는 사방 같은 오류 색 테두리로 가르고, 거절이 많으면 상자 안에서 굴린다.
-->
<script lang="ts">
	import CircleAlertIcon from '@lucide/svelte/icons/circle-alert';
	import type { ScreenErrorJson } from './catalog.wire.ts';

	let { errors, compact = false }: { errors: readonly ScreenErrorJson[]; compact?: boolean } = $props();
</script>

<div
	class={['shrink-0 overflow-y-auto border border-destructive/50 bg-background wrap-anywhere',
		compact ? 'max-h-32 p-2' : 'max-h-64 rounded-lg p-pane']}
	data-testid="build-error"
	role="alert"
>
	<h2 class="flex items-center gap-1.5 font-semibold text-destructive">
		<CircleAlertIcon class="size-3.5 shrink-0" aria-hidden="true" />
		빌드가 거절됐습니다.
	</h2>
	<ul class="mt-2 flex flex-col gap-3">
		{#each errors as error, i (i)}
			<li class="flex flex-col gap-1">
				<p class="flex flex-wrap items-baseline gap-x-2">
					<code class="font-mono text-2xs font-medium text-destructive">{error.rule}</code>
					{#if error.scene !== null}<span class="font-mono text-2xs text-muted-foreground">{error.scene}</span>{/if}
				</p>
				<pre class="font-mono text-2xs whitespace-pre-wrap">{error.message}</pre>
			</li>
		{/each}
	</ul>
</div>
