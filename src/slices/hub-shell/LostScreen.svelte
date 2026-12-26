<!--
	열지 못한 화면의 본문. 허브 틀 안에서 무엇이 없는지와 갈 곳을 보인다. 없는 실험이면 버린 실험을 되살리는 창을 여기서 연다.
	잠시 읽지 못한 것이면 다시 불러오기를 둔다. 무엇을 말할지는 lost.values.ts 가 고른다.
-->
<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import LoadFailure from '$hub-ui/parts/LoadFailure.svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import ExperimentDialog from './ExperimentDialog.svelte';
	import { lostOf, missingDeck, MissingDeck, MissingExperiment, UnreadPage } from './lost.values.ts';

	/** 화면은 열렸지만 그 주소의 덱이 없다 */
	let { deck = false }: { deck?: boolean } = $props();

	const lost = $derived(deck ? missingDeck(page.params.name) : lostOf({
		httpStatus: page.status, route: page.route.id, name: page.params.name, message: page.error?.message ?? ''
	}));
	let restoring = $state(false);

	/** 되살린 것이 이 주소의 실험이면 그 화면이 열린다 */
	function close() {
		restoring = false;
		void invalidateAll();
	}
</script>

<svelte:head>
	<title>{lost instanceof UnreadPage ? '열지 못한 화면' : '없는 화면'} · 발표 허브</title>
</svelte:head>

{#if lost instanceof UnreadPage}
	<LoadFailure message="화면을 불러오지 못했습니다." detail={lost.detail} retry={() => void invalidateAll()} data-testid="lost" />
{:else}
	<div class="flex min-w-0 flex-col items-center gap-1.5 px-page py-16 text-center" data-testid="lost">
		{#if lost instanceof MissingExperiment}
			<h2 class="max-w-full text-sm font-semibold text-balance wrap-anywhere">{lost.name === null ? '그런 이름의 실험이 없습니다.' : `‘${lost.name}’ 실험이 없습니다.`}</h2>
			<p class="max-w-md break-keep text-balance text-muted-foreground">버렸거나 다른 기기에만 있는 실험일 수 있습니다. 버린 실험은 보관 기한 안에 되살릴 수 있습니다.</p>
		{:else if lost instanceof MissingDeck}
			<h2 class="text-sm font-semibold">{lost.workspace === null ? '없는 덱입니다.' : '이 실험에 없는 덱입니다.'}</h2>
			<p class="max-w-md break-keep text-balance text-muted-foreground">삭제했거나 주소가 바뀐 덱일 수 있습니다.</p>
		{:else}
			<h2 class="text-sm font-semibold">없는 주소입니다.</h2>
			<p class="max-w-md break-keep text-balance text-muted-foreground"><code class="wrap-anywhere">{page.url.pathname}</code> 에는 화면이 없습니다. 주소가 끝까지 맞는지 확인하세요.</p>
		{/if}
		<div class="mt-3 flex flex-wrap justify-center gap-2">
			<Button class="[@media(hover:none)]:min-h-11" href={lost instanceof MissingDeck && lost.workspace !== null ? resolve('/(hub)/w/[name]/decks', { name: lost.workspace }) : resolve('/(hub)/(live)/decks')}>{lost instanceof MissingExperiment ? '라이브의 덱 목록' : '덱 목록'}</Button>
			{#if lost instanceof MissingExperiment}
				<Button class="[@media(hover:none)]:min-h-11" variant="outline" onclick={() => (restoring = true)}>버린 실험 복원</Button>
			{/if}
		</div>
	</div>
{/if}

{#if restoring}
	<ExperimentDialog mode="restore" current={null} available={[]} onclose={close} />
{/if}
