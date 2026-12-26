<!-- 덱을 마지막으로 고친 때. 지난 시간으로 적고, 정확한 때는 도움말로 보인다. -->
<script lang="ts">
	import { agoText } from './list-view.values.ts';
	import { now } from './minute.svelte.ts';

	let { at }: { at: number } = $props();

	const exact = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'long', timeStyle: 'short', hourCycle: 'h23' });
	const date = $derived(new Date(at));
</script>

<time class="shrink-0 tabular-nums" datetime={date.toISOString()} title="{exact.format(date)}에 수정" data-testid="deck-edited">
	<span class="sr-only">마지막 수정</span> {agoText(at, now())}
</time>
