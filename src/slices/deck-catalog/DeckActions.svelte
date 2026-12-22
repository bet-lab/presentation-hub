<script lang="ts">
	import { Button } from '$hub-ui/ui/button/index.ts';

	let { id, name, presentUrl, duplicate }: {
		id: string;
		name: string;
		presentUrl(id: string): string;
		duplicate?: (id: string, opener: HTMLElement) => void;
	} = $props();
</script>

<div class="flex shrink-0 items-center gap-1">
	<Button variant="ghost" size="sm" disabled={!duplicate} aria-label={name + ' 복제'}
		onclick={(e) => duplicate?.(id, e.currentTarget)}>복제</Button>
	<Button variant="outline" size="sm" href={presentUrl(id)} target="_blank" rel="external noopener"
		aria-label={name + ' 발표 (새 탭)'} data-testid="deck-present">발표</Button>
</div>
