<!-- 버전 하나의 이름과 단추. 나란히·크게·전체에서 그림 아래에 놓는다. -->
<script lang="ts">
	import { tick } from 'svelte';
	import Check from '@lucide/svelte/icons/check';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import type { SegmentJson, TakeJson } from './format.wire.ts';
	import type { EditorPart } from './editor.client.ts';
	import type { TakeMarking } from './take-marks.svelte.ts';
	import { dayOf } from './take-view.client.ts';
	import TakeMenu from './TakeMenu.svelte';

	let { view, actions, segment, take, why, marks, marking, menu = true, use, removed }: EditorPart & {
		segment: SegmentJson; take: TakeJson;
		/** 지금 그릴 수 없는 까닭 */
		why: string | null;
		marks: TakeMarking;
		/** 삭제할 버전을 고르는 칸을 보인다 */
		marking: boolean;
		menu?: boolean;
		use(): void; removed(): void;
	} = $props();
	const row = $derived(marks.plan?.rows.get(segment.id));
	const gone = $derived(marks.has(segment.id, take.id));
	/** 쓰는 버전을 골라, 이 버전으로 대신할지 정해야 한다 */
	const instead = $derived(!gone && !take.use && (segment.takes ?? []).some((other) => other.use && marks.has(segment.id, other.id)));
	/** 남는 것이 이것 하나다 */
	const last = $derived(!gone && (segment.takes?.length ?? 0) - (row?.gone.length ?? 0) === 1);
	const tall = '[@media(hover:none)]:min-h-11';

	let box = $state<HTMLElement>();
	/** 쓰려고 누른 단추는 쓰게 되면 글로 바뀐다. 초점이 사라졌으면 같은 버전의 「삭제」 칸에서 이어 간다 */
	let pressed = false;
	$effect(() => {
		if (!take.use && row?.next !== take.id) return;
		if (pressed && document.activeElement === document.body) box?.querySelector<HTMLElement>('[data-mark]')?.focus({ preventScroll: true });
		pressed = false;
	});
	/** 고르면 그림 위에 안내가 생기거나 없어진다. 이어서 누를 단추가 밀리지 않게 그만큼 굴린다 */
	async function steady(change: () => void) {
		const top = box?.getBoundingClientRect().top;
		change();
		await tick();
		if (!box || top === undefined) return;
		const list = box.closest('[data-list-scroll]');
		const scroller = list && list.scrollHeight > list.clientHeight ? list : document.scrollingElement;
		if (scroller) scroller.scrollTop += box.getBoundingClientRect().top - top;
	}
</script>

<div bind:this={box} class="label" class:marking data-take-label={take.id}>
	<div class="rows">
	<span class="name truncate text-sm font-semibold" title={take.name}>{take.name}</span>
	<span class="memo text-muted-foreground" title={take.why}>{[dayOf(take.made), take.why].filter(Boolean).join(' · ')}</span>
	<div class="does flex items-center gap-1">
		{#if row?.next === take.id}
			<span class="flex h-control items-center gap-1 px-2 font-semibold text-selected"><Check size={14} aria-hidden="true" />대신 쓸 버전</span>
		{:else if take.use}
			<span class="flex h-control items-center gap-1 px-2 font-semibold {row?.next ? 'text-muted-foreground' : 'text-selected'}"><Check size={14} aria-hidden="true" />쓰는 중</span>
		{:else if instead}
			<Button variant="outline" class={(row?.open ? 'border-selected text-selected ' : '') + tall} disabled={!view.writable || !row?.left.includes(take.id)} title={row?.left.includes(take.id) ? undefined : why} data-instead={take.id}
				aria-label={take.name + ' · 대신 쓰기'} onclick={() => { pressed = true; void steady(() => marks.instead(segment.id, take.id)); }}>대신 쓰기</Button>
		{:else if !gone}
			<Button variant="outline" class={tall} disabled={!view.writable || why !== null} title={why ?? undefined} data-use={take.id}
				aria-label={take.name + ' · 이걸로 쓰기'} onclick={() => { pressed = true; use(); }}>이걸로 쓰기</Button>
		{/if}
		{#if marking}
			<label class="mark flex h-control items-center gap-1.5 rounded-md border px-2 font-medium {tall}" class:gone title={last ? '슬라이드마다 버전 하나는 남깁니다' : undefined}>
				<input type="checkbox" checked={gone} disabled={!view.writable || last} data-mark={take.id}
					aria-label={take.name + ' · 삭제'} onchange={() => void steady(() => marks.toggle(segment.id, take.id))} />삭제
			</label>
		{/if}
		{#if menu}<TakeMenu {view} {actions} {segment} {take} {removed} />{/if}
	</div>
	</div>
</div>

<style>
	.label { container-type: inline-size; min-width: 0; }
	.rows { display: grid; grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: 'name does' 'memo does'; align-content: start; column-gap: 0.5rem; }
	/* 단추가 늘어도 이름이 잘리거나 줄이 밀리지 않게, 좁으면 이름에 한 줄을 준다. */
	@container (max-width: 21rem) { .marking > .rows { grid-template-areas: 'name name' 'memo does'; } }
	.name { grid-area: name; }
	.does { grid-area: does; align-self: start; }
	.memo { grid-area: memo; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
	.mark { cursor: pointer; }
	.mark:has(:disabled) { cursor: default; color: var(--muted-foreground); }
	.mark.gone { border-color: var(--destructive); color: var(--destructive); }
	.mark:has(:focus-visible) { outline: 2px solid var(--ring); outline-offset: 1px; }
	input { accent-color: var(--destructive); outline: none; }
</style>
