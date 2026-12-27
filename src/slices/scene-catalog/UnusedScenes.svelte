<!--
	어느 덱에도, 버전에도 없는 슬라이드를 모아 보이고, 고른 것을 한 번에 삭제한다. 하나도 없거나, 찾거나 덱 하나를 보는 동안에는 그리지 않는다.
	지금 내용의 빌드가 끝나지 않아 가릴 수 없는 동안에는 앞서 받은 목록을 두고 다시 묻는다.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import PickBar from '$hub-ui/parts/PickBar.svelte';
	import PickButton from '$hub-ui/parts/PickButton.svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import ScenePicture from './ScenePicture.svelte';
	import { createPictureQueue } from './scene-pictures.client.ts';
	import { attachUnused, removeScenes, settleUnused, shown } from './scene-removal.svelte.ts';
	import { readUnusedListing, togglePick, type UnusedListing, type UnusedRow } from './unused-scenes.client.ts';

	let { listUrl, removalUrl, eventsUrl, openEvents, view, picture }: {
		listUrl: string;
		removalUrl: string;
		/** 빌드와 덱의 알림 */
		eventsUrl: string;
		openEvents(url: string): EventTarget & { close(): void };
		/** 화면의 보기 상태. 찾는 말은 q, 볼 덱은 from이다 */
		view: { get(name: string): string | null };
		/** 슬라이드 그림의 주소. tag는 그 판의 이름이라 바뀐 그림을 새로 받게 한다 */
		picture(id: string, tag: string, width: 384 | 768): string;
	} = $props();

	const AGAIN_MS = 3000;
	const uid = $props.id();
	const watchPicture = createPictureQueue();
	/** 칸이 200px보다 넓어지는 화면. 아래 격자의 md와 같다 */
	const wide = new MediaQuery('width >= 48rem');
	let listing = $state.raw<UnusedListing | null>(null);
	/** 마지막으로 가린 목록. 가릴 수 없는 동안에도 남긴다 */
	let rows = $state.raw<readonly UnusedRow[]>([]);
	let picked = $state.raw<readonly string[]>([]);
	let section = $state<HTMLElement>();
	const visible = $derived(view.get('q')?.trim() || view.get('from') ? [] : shown(rows));
	const chosen = $derived(visible.filter(({ id }) => picked.includes(id)));
	const writable = $derived(listing?.writable === true);
	let turn: AbortController | undefined;
	let timer: ReturnType<typeof setTimeout> | undefined;

	/** 겹치면 마지막에 시작한 것만 쓴다. 읽지 못했거나 아직 가리지 못했으면 잠시 뒤 다시 묻는다. */
	async function load(): Promise<void> {
		turn?.abort();
		clearTimeout(timer);
		const { signal } = turn = new AbortController();
		const settle = settleUnused();
		const got = await fetch(listUrl, { cache: 'no-store', signal })
			.then(async (response) => response.ok ? readUnusedListing(await response.json()) : null).catch(() => null);
		if (signal.aborted) return;
		if (got) listing = got;
		if (got?.scenes) {
			rows = got.scenes;
			settle();
		} else timer = setTimeout(load, AGAIN_MS);
	}

	onMount(() => {
		const detach = attachUnused(load);
		const events = openEvents(eventsUrl);
		for (const type of ['build', 'decks', 'finals', 'requests']) events.addEventListener(type, () => { void load(); });
		void load();
		return () => { detach(); turn?.abort(); clearTimeout(timer); events.close(); };
	});

	function remove() {
		const scenes = chosen;
		// 모두 삭제하면 이 구역도 없어지므로 초점을 본문에 둔다.
		(scenes.length < visible.length ? section : section?.closest('main'))?.focus({ preventScroll: true });
		picked = [];
		void removeScenes(removalUrl, scenes);
	}
</script>

{#if visible.length}
	<section bind:this={section} tabindex="-1" aria-labelledby="{uid}-title" class="border-t outline-none" data-unused-scenes>
		<div class="px-page py-4">
			<div class="mb-2 flex flex-wrap items-baseline gap-x-3">
				<h2 id="{uid}-title" class="font-semibold">덱에 없는 슬라이드</h2>
				<p class="text-muted-foreground tabular-nums">{visible.length}장 · 어느 덱에도, 버전에도 없습니다.</p>
			</div>
			<ul class="grid grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] gap-x-4 gap-y-5 md:grid-cols-[repeat(auto-fill,minmax(12.5rem,1fr))]" aria-labelledby="{uid}-title">
				{#each visible as scene (scene.id)}
					{@const pressed = picked.includes(scene.id)}
					<li class="group relative min-w-0" data-unused-scene={scene.id}>
						<div class={['mb-1.5 rounded-sm [&>[data-picture]]:max-w-none [&>[data-picture]]:rounded-sm', pressed && 'outline-2 outline-primary']}>
							{#key scene.tag}<ScenePicture src={picture(scene.id, scene.tag, wide.current ? 768 : 384)} none={false} descriptionId="{uid}-{scene.id}" {watchPicture} />{/key}
						</div>
						<p class="line-clamp-1 font-medium break-all" title={scene.name}>{scene.name}</p>
						<p class="truncate text-2xs text-muted-foreground tabular-nums" title={scene.id}>{scene.with.length ? `변형 ${scene.with.length}장과 함께 삭제` : scene.id}</p>
						{#if writable}
							<PickButton label="「{scene.name}」 고르기" {pressed} picking onclick={() => { picked = togglePick(visible, picked, scene.id); }}
								class="inset-0 size-full place-items-start justify-items-end p-1.5 [@media(hover:none)]:size-full" />
						{/if}
					</li>
				{/each}
			</ul>
		</div>
		{#if chosen.length}
			<PickBar label="덱에 없는 슬라이드에서 고른 것" count={chosen.length} unit="장" clear={() => { picked = []; }}
				all={chosen.length < visible.length ? () => { picked = visible.map(({ id }) => id); } : undefined}>
				<Button variant="destructive" onclick={remove}>삭제</Button>
			</PickBar>
		{/if}
	</section>
{/if}
