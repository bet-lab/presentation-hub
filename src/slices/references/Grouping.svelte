<!-- 이 참고가 들어간 묶음을 보이고, 위의 「대상」에서 고른 만큼을 묶음에 넣는다. -->
<script lang="ts">
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Input } from '$hub-ui/ui/input/index.ts';
	import NativeSelect from '$hub-ui/parts/NativeSelect.svelte';
	import type { Group } from './browser.client.ts';
	import { countIn, errands, send } from './grouping.svelte.ts';
	import { itemPieces, type LibraryItemJson } from './item.wire.ts';
	import { pieceName } from './readings.client.ts';

	let { item, piece, sets, writable, api, reload, into = $bindable() }: {
		item: LibraryItemJson; piece?: string; sets: Group[]; writable: boolean; api: string; reload: () => Promise<unknown>;
		/** 마지막에 고른 묶음. 비어 있으면 새 묶음이다. */
		into?: string;
	} = $props();
	const heading = $props.id();
	const places = $derived(sets.flatMap((set) => set.members.flatMap((member, at) => member.item === item.id ? [{ set, member, at }] : [])));
	const waiting = $derived(errands(api).filter(({ member }) => member.item === item.id));
	const goal = $derived(into === '' || sets.some(({ id }) => id === into) ? into : sets[0]?.id ?? '');
	const target = $derived(piece ? { item: item.id, piece } : { item: item.id });
	const inside = $derived(countIn(sets.find(({ id }) => id === goal)?.members ?? [], target) > 0 ||
		waiting.some(({ act, set, member }) => act === 'add' && set !== '' && set === goal && member.piece === piece));
	/** 주소가 없는 쪽을 가리킬 수 있다. */
	const missing = $derived(!!piece && !itemPieces(item).includes(piece));
	let name = $state('');
	let section: HTMLElement;

	/** 누른 단추가 사라지거나 잠기기 전에 초점을 이 칸에 둔다. */
	const stay = () => section.focus({ preventScroll: true });

	async function add() {
		const set = sets.find(({ id }) => id === goal);
		const typed = name.trim().replace(/\s+/g, ' ');
		if (!writable || missing || inside || !(set || typed)) return;
		stay();
		name = '';
		const id = await send({ api, reload, act: 'add', set: set?.id ?? '', name: set?.name ?? typed, member: target, count: 1 });
		// 만들지 못한 이름은 칸에 돌려놓고, 만들었으면 다음 참고도 그 묶음에 넣게 한다. 그사이 새로 적은 이름은 건드리지 않는다.
		if (set || name) return;
		if (id) into = id;
		else name = typed;
	}

	function remove({ set, member, at }: (typeof places)[number]) {
		stay();
		void send({ api, reload, act: 'remove', set: set.id, name: set.name, member, at, count: countIn(set.members, member) - 1 });
	}
</script>

<section bind:this={section} tabindex="-1" aria-labelledby={heading} data-grouping
	class="min-w-0 space-y-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
	<h3 id={heading} class="text-sm font-semibold">묶음</h3>
	{#if places.length || waiting.length}
		<ul class="divide-y divide-border border-y border-border">
			{#each places as place (place.set.id + '/' + place.at)}
				{@const part = pieceName(item.kind, place.member.piece)}
				<li class="flex items-center justify-between gap-3 py-1.5">
					<div class="min-w-0">
						<p><span class="font-medium">{place.set.name}</span> <span class="text-muted-foreground">· {part}</span></p>
						{#if place.member.note}<p class="text-muted-foreground">{place.member.note}</p>{/if}
					</div>
					{#if waiting.some(({ act, set, at }) => act === 'remove' && set === place.set.id && at === place.at)}
						<p role="status" class="shrink-0 text-muted-foreground">빼는 중입니다.</p>
					{:else}
						<Button variant="outline" size="sm" class="shrink-0 [@media(hover:none)]:min-h-11" disabled={!writable}
							aria-label={`「${place.set.name}」에서 ${part} 빼기`} onclick={() => remove(place)}>빼기</Button>
					{/if}
				</li>
			{/each}
			{#each waiting.filter(({ act }) => act === 'add') as errand (errand)}
				<li class="flex items-center justify-between gap-3 py-1.5">
					<p class="min-w-0"><span class="font-medium">{errand.name}</span> <span class="text-muted-foreground">· {pieceName(item.kind, errand.member.piece)}</span></p>
					<p role="status" class="shrink-0 text-muted-foreground">넣는 중입니다.</p>
				</li>
			{/each}
		</ul>
	{:else}
		<p class="text-muted-foreground">아직 들어간 묶음이 없습니다.</p>
	{/if}
	<form class="flex flex-wrap items-center gap-2" onsubmit={(event) => { event.preventDefault(); void add(); }}>
		<NativeSelect class="max-w-full" aria-label="넣을 묶음" disabled={!writable} value={goal} onchange={(event) => into = event.currentTarget.value}>
			{#each sets as set (set.id)}<option value={set.id}>{set.name}</option>{/each}
			<option value="">새 묶음</option>
		</NativeSelect>
		{#if goal === ''}
			<Input class="min-w-32 flex-1 basis-32 [@media(hover:none)]:h-11" aria-label="새 묶음 이름" placeholder="묶음 이름" maxlength={60} autocomplete="off"
				disabled={!writable} bind:value={name} />
		{/if}
		<Button type="submit" variant="outline" class="[@media(hover:none)]:min-h-11" disabled={!writable || missing || inside || (goal === '' && !name.trim())}>
			{inside ? '이미 들어 있습니다' : piece ? pieceName(item.kind, piece) + ' 넣기' : '넣기'}
		</Button>
	</form>
</section>
