<!-- 비교하는 덱이 지금 쓰는 테마에는 그렇다고 적고, 다른 테마에는 그 덱의 테마로 바꾸는 단추를 둔다. -->
<script lang="ts">
	import Check from '@lucide/svelte/icons/check';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import type { ThemeMeta } from './theme.wire.ts';

	let {
		theme, using, locked, applying, prominent = false, deckTitle = '', deckId = '', showDeckId = false, slideCount = null,
		blockedReason = '', blockedReasonId, refusal = '', warning = '', use
	}: {
		theme: ThemeMeta;
		/** 그 덱이 지금 쓰는 테마의 id */
		using: string;
		/** 이 덱을 저장할 수 없거나 이 테마로 그릴 수 없거나 바꾸는 중이다 */
		locked: boolean;
		/** 이 테마를 그 덱에 적용하고 있다. 저장이 끝날 때까지 몇 초 걸린다 */
		applying: boolean;
		/** 확대 화면에서는 적용 단추를 주 실행 단추로 강조한다 */
		prominent?: boolean;
		deckTitle?: string;
		deckId?: string;
		showDeckId?: boolean;
		slideCount?: number | null;
		/** 최신 덱 판을 확인하지 못해 적용이 막힌 이유 */
		blockedReason?: string;
		blockedReasonId?: string;
		/** 이 테마만 적용할 수 없는 까닭. 단추 옆에 적는다 */
		refusal?: string;
		/** 막지는 않지만 덱의 언어를 다 지원하지 않는다는 안내. 지금 쓰는 테마에도 적는다 */
		warning?: string;
		use: () => void;
	} = $props();
	const label = $derived(applying ? '적용 중' : '이 덱에 쓰기');
	const targetLabel = $derived(
		deckTitle
			? (showDeckId && deckId ? (deckTitle === deckId ? `ID ${deckId}` : `${deckTitle} (ID ${deckId})`) : deckTitle)
			: (showDeckId && deckId ? `ID ${deckId}` : '')
	);
	const scope = $derived(targetLabel ? (slideCount ? `${targetLabel} 슬라이드 ${slideCount}장 전체` : `${targetLabel} 덱 전체`) : '');
	const accessible = $derived(
		prominent
			? (applying ? `적용 중 · ${theme.name}` : scope ? `${theme.name} 적용 · ${scope}` : `${theme.name} 적용`)
			: (scope ? `${label} · ${theme.name} (${scope})` : `${label} · ${theme.name}`)
	);
	const noteId = $props.id();
	/** 지금 쓰는 테마에는 적용을 막는 까닭을 적지 않는다 */
	const refused = $derived(using === theme.id ? '' : refusal);
	const described = $derived([(refused || warning) && noteId, locked && blockedReason && blockedReasonId].filter(Boolean).join(' ') || undefined);
	const tip = $derived(refusal ? refusal : locked && blockedReason ? blockedReason : prominent && !applying ? `${theme.name} 적용` : undefined);
</script>

{#if using === theme.id}
	<span class={['inline-flex items-center gap-1 rounded-sm bg-accent text-2xs font-medium text-accent-foreground',
		prominent ? 'px-2 py-1' : 'px-1.5 py-0.5']} data-using={theme.id}>
		{#if prominent}<Check class="size-3.5 shrink-0" aria-hidden="true" />{/if}지금 쓰는 테마
	</span>
{:else}
	<!-- 「적용 중」이 더 짧다. 폭이 줄면 옆의 단추가 윗줄로 올라가 아래 그림이 움직인다 -->
	<Button variant={prominent ? 'default' : 'outline'} disabled={locked || !!refusal} data-use={theme.id} aria-busy={applying}
		aria-label={accessible} aria-describedby={described} title={tip}
		class={[prominent ? 'min-w-0 max-w-full max-sm:w-full [@media(hover:none)]:min-h-11' : 'min-w-21', applying && 'disabled:opacity-100']}
		onclick={use}>
		{#if prominent && !applying}
			<span class="min-w-0 truncate">{theme.name}</span> <span class="shrink-0">적용</span>
		{:else}
			{label}
		{/if}
	</Button>
{/if}
{#if refused || warning}
	<p id={noteId} data-apply-refused={refused ? '' : undefined} data-language-warning={refused ? undefined : ''}
		class={['min-w-0 text-pretty text-2xs sm:ml-1.5 @max-md:order-last @max-md:mt-1 @max-md:ml-0 @max-md:basis-full', refused ? 'text-muted-foreground' : 'text-warning']}>{refused || warning}</p>
{/if}
