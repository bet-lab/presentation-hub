<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { beforeNavigate } from '$app/navigation';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { choices, loadOriginal, names, type Original, type Snapshot } from './asset-screen.client.ts';
	import { panelEscape } from './keyboard.client.ts';
	import { capture } from './pictures.client.ts';
	import AssetForm from './AssetForm.svelte';
	import LibraryPicture from './LibraryPicture.svelte';

	let { api, library, from, query, sources, writable, close, saved }: {
		api: string; library: string; from: string | null; query: string; sources: Original[]; writable: boolean;
		close: () => Promise<void>; saved: (id: string) => Promise<void>;
	} = $props();
	let source = $state.raw<Snapshot>();
	let pending = $state(false);
	let error = $state('');
	let dirty = $state(false);
	let saving = $state(false);
	/** 저장이 끝나 상세로 옮기는 중이다. 양식은 잠근 채 떠나게 둔다. */
	let stored = $state(false);
	let request: AbortController | undefined;
	let selected = $state('');
	let heading: HTMLHeadingElement | undefined = $state();
	const leave = () => stored || !saving && (!dirty || window.confirm('저장하지 않은 애셋이 있습니다. 나갈까요?'));

	beforeNavigate((navigation) => {
		if (!navigation.willUnload && !leave()) navigation.cancel();
	});
	function unload(event: BeforeUnloadEvent) {
		if (!stored && (dirty || saving)) { event.preventDefault(); event.returnValue = true; }
	}

	async function choose(id: string) {
		if (!leave()) return;
		dirty = false;
		request?.abort();
		const current = request = new AbortController();
		selected = id;
		source = undefined;
		error = '';
		pending = true;
		try {
			const next = await loadOriginal(api, id, current.signal);
			if (!next) throw new Error();
			if (!current.signal.aborted) source = next;
		} catch {
			if (!current.signal.aborted) error = '원본을 불러오지 못했습니다. 참고 목록과 연결을 확인하세요.';
		} finally {
			if (!current.signal.aborted) {
				pending = false;
				await tick();
				heading?.focus();
			}
		}
	}

	async function back() {
		if (!leave()) return;
		dirty = false;
		if (selected && !from) {
			request?.abort();
			source = undefined;
			selected = '';
			error = '';
			pending = false;
			await tick();
			heading?.focus();
		} else await close();
	}

	onMount(() => {
		if (from !== null) {
			if (sources.some((item) => item.id === from)) void choose(from);
			else error = '가져올 수 있는 원본을 찾지 못했습니다.';
		}
		return () => request?.abort();
	});
</script>

<svelte:window onbeforeunload={unload} onkeydown={(event) => {
	if (panelEscape(event)) { event.preventDefault(); void back(); }
}} />

<div class="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
	<h2 bind:this={heading} tabindex="-1" class="text-base font-semibold outline-none">참고에서 가져오기</h2>
	<Button variant="outline" disabled={saving} onclick={back}>{selected && !from ? '다른 참고 고르기' : '닫기'}</Button>
</div>
{#if error}
	<p class="pt-4" role="alert">{error}
		{#if selected}<Button variant="outline" onclick={() => choose(selected)}>다시 불러오기</Button>{/if}
	</p>
{:else if pending}
	<p class="pt-4" role="status">원본을 불러오는 중입니다.</p>
{:else if source}
	{#key source}
		<AssetForm {source} {api} {writable} {library} {query} bind:dirty bind:saving bind:stored
			reload={() => choose(selected)} {saved} />
	{/key}
{:else}
	<ul class="divide-y divide-border">
		{#each sources as item (item.id)}
			<li>
				<button type="button" class="flex w-full cursor-pointer items-center gap-3 p-2 text-left hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
					onclick={() => choose(item.id)}>
					<span class="w-32 shrink-0 border border-border"><LibraryPicture fallback={capture(item)} alt="" /></span>
					<span class="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-1">
						<span class="text-sm font-medium">{item.title}</span>
						<span class="text-muted-foreground">{choices(item).available.map((kind) => names[kind]).join(' · ')}</span>
					</span>
				</button>
			</li>
		{:else}
			<li class="py-6">그림, 영상, 색이나 글꼴이 있는 참고가 없습니다. <Button variant="link" href={library}>참고 보기</Button></li>
		{/each}
	</ul>
{/if}
