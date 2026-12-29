<!--
	어느 덱에도, 버전에도 없는 슬라이드를 모아 보이고, 고른 것을 한 번에 삭제한다. 하나도 없거나, 찾거나 덱 하나를 보는 동안에는 그리지 않는다.
	지금 내용의 빌드가 끝나지 않아 가릴 수 없는 동안에는 앞서 받은 목록을 두고 다시 묻는다. 읽지 못한 파일이 있으면 목록 대신 그 파일을 알린다.
-->
<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import { createListSubscription } from '$hub-ui/parts/list-subscription.ts';
	import PickBar from '$hub-ui/parts/PickBar.svelte';
	import PickButton from '$hub-ui/parts/PickButton.svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import ScenePicture from './ScenePicture.svelte';
	import { createPictureQueue } from './scene-pictures.client.ts';
	import { attachUnused, removeScenes, settleUnused, shown } from './scene-removal.svelte.ts';
	import { pickAll, readUnusedListing, togetherText, togglePick, type UnusedListing, type UnusedRow } from './unused-scenes.client.ts';

	let { listUrl, removalUrl, eventsUrl, openEvents, whole, picture }: {
		listUrl: string;
		removalUrl: string;
		/** 빌드와 덱, 참고, 저장 전에 연 발표의 알림 */
		eventsUrl: string;
		openEvents(url: string): EventTarget & { readonly readyState: number; close(): void };
		/** 위의 화면이 모든 덱을 보이는 중이다. 찾거나 덱 하나를 보는 동안에는 이 구역을 감추고 고른 것은 둔다 */
		whole: boolean;
		/** 슬라이드 그림의 주소. tag는 그 판의 이름이라 바뀐 그림을 새로 받게 한다 */
		picture(id: string, tag: string, width: 384 | 768): string;
	} = $props();

	/** 다시 묻기까지 쉬는 시간이다. 빌드는 곧 끝나고, 읽지 못한 파일은 사람이 고쳐야 한다. 외부 변경의 잠금은 풀려도 알림이 없다 */
	const WAIT_MS = { building: 3_000, held: 5_000, unread: 15_000 };
	const ANSWER_MS = 60_000;
	const uid = $props.id();
	const watchPicture = createPictureQueue();
	/** 칸이 200px보다 넓어지는 화면. 아래 격자의 md와 같다 */
	const wide = new MediaQuery('width >= 48rem');
	let listing = $state.raw<UnusedListing | null>(null);
	/** 마지막으로 가린 목록. 가릴 수 없는 동안에도 남긴다 */
	let rows = $state.raw<readonly UnusedRow[]>([]);
	/** 고를 때 본 판이다. 그 뒤에 바뀌었거나 쓰는 곳이 생겼으면 서버가 모두 남긴다 */
	let picked = $state.raw<readonly UnusedRow[]>([]);
	let section = $state<HTMLElement>();
	const unread = $derived(listing?.unread ?? null);
	const visible = $derived(whole && unread === null ? shown(rows) : []);
	const chosen = $derived(new Set(picked.map(({ id }) => id)));
	const writable = $derived(listing?.writable === true);
	let timer: ReturnType<typeof setTimeout> | undefined;

	/** 겹치면 마지막에 시작한 것만 쓴다. 읽지 못했거나 아직 가리지 못했으면 잠시 뒤 다시 묻는다. */
	const { load, follow } = createListSubscription(async (signal) => {
		clearTimeout(timer);
		const settle = settleUnused();
		const response = await fetch(listUrl, { cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(ANSWER_MS)]) })
			.catch(() => null);
		const got = response?.ok ? await response.json().then(readUnusedListing).catch(() => null) : null;
		if (signal.aborted) return null;
		if (got) listing = got;
		if (got?.scenes) {
			rows = got.scenes;
			settle();
		}
		if (!got?.scenes) again(got?.unread ? WAIT_MS.unread : WAIT_MS.building);
		else if (got.held) again(WAIT_MS.held);
		return got && response ? response.headers.get('X-Hub-Event-Revision') : null;
	});

	/** 보이지 않는 탭에서는 다시 보일 때까지 미룬다. */
	function again(wait: number) {
		timer = setTimeout(() => { if (document.visibilityState === 'visible') void load(); else again(wait); }, wait);
	}

	onMount(() => {
		const detach = attachUnused({ reload: load, seen: () => whole });
		const refresh = () => { void load(); };
		const stop = follow({
			open: () => openEvents(eventsUrl), retryClosed: true,
			changes: { build: refresh, decks: refresh, finals: refresh, library: refresh, presents: refresh, requests: refresh }
		});
		return () => { detach(); stop(); clearTimeout(timer); };
	});

	// 알림을 받고 초점이 있던 단추가 없어지면 이 구역에, 구역까지 없어지면 본문에 초점을 둔다.
	$effect.pre(() => {
		void [visible, writable, unread];
		const held = document.activeElement;
		if (!held || !section?.contains(held)) return;
		const main = section.closest('main');
		void tick().then(() => {
			if (!held.isConnected && document.activeElement === document.body) (section ?? main)?.focus({ preventScroll: true });
		});
	});

	/** 고르기 줄이 사라지므로 초점을 이 구역에 둔다. */
	function clear() {
		picked = [];
		section?.focus({ preventScroll: true });
	}

	async function remove() {
		const scenes = picked;
		// 모두 삭제하면 이 구역도 없어지므로 초점을 본문에 둔다.
		(visible.every(({ id }) => chosen.has(id)) ? section?.closest('main') : section)?.focus({ preventScroll: true });
		const cleared: readonly UnusedRow[] = picked = [];
		const again = await removeScenes(removalUrl, scenes);
		// 기다리는 동안 다른 것을 고르기 시작했으면, 앞에 고른 것을 거기에 섞지 않는다.
		if (picked === cleared) picked = again;
	}
</script>

{#if whole && (unread !== null || visible.length)}
	<section bind:this={section} tabindex="-1" aria-labelledby="{uid}-title" class="border-t outline-none" data-unused-scenes>
		<div class="px-page py-4">
			<div class="mb-2 flex flex-wrap items-baseline gap-x-3">
				<h2 id="{uid}-title" class="font-semibold">덱에 없는 슬라이드</h2>
				{#if unread === null}<p class="text-muted-foreground tabular-nums">{visible.length}장 · 어느 덱에도, 버전에도 없습니다.</p>{/if}
			</div>
			{#if unread !== null}
				<p class="text-muted-foreground">읽지 못한 파일이 있어 목록을 만들지 못했습니다: <span class="wrap-anywhere">{unread}</span></p>
			{/if}
			<ul class="grid grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] gap-x-4 gap-y-5 md:grid-cols-[repeat(auto-fill,minmax(12.5rem,1fr))]" aria-labelledby="{uid}-title">
				{#each visible as scene (scene.id)}
					{@const pressed = chosen.has(scene.id)}
					{@const under = togetherText(visible, scene) ?? scene.id}
					<li class="group relative min-w-0" data-unused-scene={scene.id}>
						<div class={['mb-1.5 rounded-sm [&>[data-picture]]:max-w-none [&>[data-picture]]:rounded-sm', pressed && 'outline-2 outline-primary']}>
							{#key scene.tag}<ScenePicture src={picture(scene.id, scene.tag, wide.current ? 768 : 384)} none={false} descriptionId="{uid}-{scene.id}" {watchPicture} />{/key}
						</div>
						<p class="line-clamp-1 font-medium break-all" title={scene.name}>{scene.name}</p>
						<p class="truncate text-2xs text-muted-foreground tabular-nums" title={under}>{under}</p>
						{#if writable}
							<PickButton label="「{scene.name}」 고르기" {pressed} picking onclick={() => { picked = togglePick(visible, picked, scene.id); }}
								class="inset-0 size-full place-items-start justify-items-end p-1.5 [@media(hover:none)]:size-full" />
						{/if}
					</li>
				{/each}
			</ul>
		</div>
		{#if picked.length && unread === null}
			<PickBar label="덱에 없는 슬라이드에서 고른 것" count={picked.length} unit="장" {clear}
				all={writable && visible.some(({ id }) => !chosen.has(id)) ? () => { picked = pickAll(visible, picked); } : undefined}>
				<Button variant="destructive" disabled={!writable} onclick={remove}>삭제</Button>
			</PickBar>
		{/if}
	</section>
{/if}
