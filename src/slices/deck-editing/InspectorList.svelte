<script lang="ts">
	import { tick, untrack, type Snippet } from 'svelte';
	import { Ellipsis, Image, Shapes, Type, Video } from '@lucide/svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as DropdownMenu from '$hub-ui/ui/dropdown-menu/index.ts';
	import * as ToggleGroup from '$hub-ui/ui/toggle-group/index.ts';
	import * as Field from '$hub-ui/ui/field/index.ts';
	import InspectorChoice from './InspectorChoice.svelte';
	import InspectorMedia from './InspectorMedia.svelte';
	import {
		fieldName, initialValue, itemAt, itemFor, itemName, mediaKind, optionName, sameItem, type Change, type FieldPath, type InspectorContext, type MediaKind
	} from './inspector.client.ts';
	import type { ItemShift } from './edit.client.ts';
	import type { JsonValue } from './format.wire.ts';
	import { boxKinds, newBox, sceneSpace, type NewBox } from './free-layout.client.ts';
	import type { FieldJson } from './ports.ts';

	let { context, field, items, examples, change, children, name, path, description }: {
		context: InspectorContext; field: FieldJson; items: JsonValue[]; examples: JsonValue[];
		change: Change; children: Snippet<[number]>; name: string; path: FieldPath; description?: string | null;
	} = $props();
	const { view, actions } = $derived(context);
	const id = $props.id();
	const label = $derived(fieldName(field));
	let selected = $state(0);
	let managing = $state(false);
	const simple = $derived(field.kind === 'text' && items.length > 0);
	// 자유 배치의 상자 목록은 무대에서 고른 상자를 따라간다.
	const boxes = $derived(view.segment?.scene === 'free-layout' && name === 'boxes');
	const shared = $derived(boxes && context.picked?.segment === view.segment?.id ? context.picked?.index : undefined);
	const index = $derived(Math.min(shared ?? selected, items.length - 1));
	// 쓰던 칸이 밀려온 다음 항목을 자기 항목으로 여기지 않게 새로 만든다.
	let last = untrack(() => ({ items, index, slot: 0 }));
	const slot = $derived.by(() => {
		const same = index === last.index && sameItem(last.items, items, index);
		last = { items, index, slot: last.slot + (same ? 0 : 1) };
		return last.slot;
	});
	let drag = $state<{ to: number; revision: number } | null>(null);
	/** 새 항목에 넣을 매체를 고르는 중이다. 고르기 전에는 덱에 아무것도 더하지 않는다. */
	let adding = $state<MediaKind | null>(null);
	let root = $state<HTMLElement>();
	/** 메뉴에서 고른 상자의 종류. 고르지 않고 닫았으면 null이다. */
	let landing: NewBox['kind'] | null = null;
	const icons = { text: Type, image: Image, shape: Shapes, video: Video };
	const touch = '[@media(hover:none)]:h-11';
	let issue = $state('');
	const options = $derived(items.map((item, i) => ({ value: String(i), label: (i + 1) + '. ' + itemName(item, field) })));
	const moving = $derived(drag !== null && drag.revision === view.revision && view.writable);
	// 그 밖의 목록은 무대에서 글을 고르면 그 글이 든 항목을 연다. 그 뒤로 항목의 차례가 바뀌면 함께 가고, 여기서 다른 항목을 고르거나 더하거나
	// 지우면 무대에서 다시 고를 때까지 그 항목에 머문다. 고친 뒤 무대가 글을 다시 찾기 전의 번호는 낡은 것이라, 번호나 고른 횟수가 바뀔 때만 옮긴다.
	// 방향키로 옮겨 보는 동안의 번호는 무대에만 그린 차례의 것이라 따르지 않는다. 놓으면 write가 그 자리를 열고, 그만두면 번호가 되돌아온다.
	const led = $derived(boxes ? undefined : itemAt(context.at, path));
	const picks = $derived(context.picks);
	let seen = -1;
	let following = false;
	$effect(() => {
		const to = led;
		if (picks !== seen) following = to !== undefined;
		seen = picks;
		untrack(() => {
			if (following && !moving && to !== undefined && to < items.length) show(to);
		});
	});
	// 애셋 화면에서 고르고 왔으면 그 애셋을 받을 첫 항목을 연다. 애셋 목록을 읽은 때 한 번이고, 그 전에 무대나 여기서 고른 항목과 쓰던 칸은 그대로 둔다.
	const asset = $derived(context.library?.assets.find((row) => row.id === view.asset));
	let placed = false;
	$effect(() => {
		if (placed || !asset) return;
		placed = true;
		untrack(() => {
			const chosen = shared !== undefined || led !== undefined || selected > 0 || root?.contains(document.activeElement);
			const to = chosen ? undefined : itemFor(field, items, asset);
			if (to !== undefined) show(to);
		});
	});
	function choose(at: number) {
		placed = true;
		following = at === led;
		show(at);
		return '';
	}
	function show(at: number) {
		selected = Math.max(0, at);
		if (boxes) context.pick(selected);
		issue = '';
		adding = null;
	}
	function write(next: JsonValue[], at: number, shift: ItemShift) {
		issue = change(next, false, shift);
		if (issue) return issue;
		if (!('move' in shift)) following = false;
		show(Math.min(at, next.length - 1));
		return '';
	}
	function append(value: JsonValue) {
		return write([...items, value], items.length, { insert: items.length });
	}
	/** 자유 배치의 상자는 보기로 채우지 않는다. 보기의 첫 상자와 같은 자리에 겹치기 때문이다. */
	function place(what: NewBox) {
		const { deck, segment } = view;
		return segment ? append(newBox(items, index, sceneSpace(deck.canvas, segment), what)) : '';
	}
	const focus = (target: string) => {
		const node = root?.querySelector<HTMLElement>(target);
		node?.focus();
		if (node instanceof HTMLTextAreaElement) node.select();
	};
	/** 그림과 영상은 매체를 고른 뒤에 상자를 만든다. 빈 참조를 저장하지 않는다. */
	function choice(kind: NewBox['kind']) {
		if (kind === 'image' || kind === 'video' || !place({ kind })) landing = kind;
	}
	/** 글은 그 글 칸이, 그림과 영상은 새로 연 매체 칸이 초점을 받는다. 매체 칸을 열면 메뉴가 사라지므로 메뉴가 닫힌 뒤에 연다. */
	function land(event: Event) {
		if (landing !== null && landing !== 'shape') event.preventDefault();
		if (landing === 'text') focus('textarea[data-field="text"]');
		else if (landing === 'image' || landing === 'video') {
			adding = landing;
			void tick().then(() => focus('[data-drop-zone]'));
		}
		landing = null;
	}
	/** 매체 칸이 준 참조로 새 항목을 만든다. 칸이 사라지므로 초점은 「추가」로 돌아간다. */
	function received(value: JsonValue) {
		const said = boxes && typeof value === 'string' && (adding === 'image' || adding === 'video') ? place({ kind: adding, src: value }) : append(value);
		if (!said) void tick().then(() => focus('[data-add-item]'));
		return said;
	}
	function add() {
		if (adding) {
			adding = null;
			void tick().then(() => focus('[data-add-item]'));
		} else if (field.kind === 'media') adding = mediaKind(label, name);
		else append(initialValue(field, examples));
	}
	function move(to: number, preview = false) {
		if (!view.writable || to < 0 || to >= items.length) return;
		if (to === index) { if (preview) actions.cancel(); return; }
		const next = [...items];
		next.splice(index, 1);
		next.splice(to, 0, items[index]);
		const shift: ItemShift = { move: [index, to] };
		if (preview) issue = change(next, true, shift);
		else write(next, to, shift);
	}
	function cancel() {
		if (moving) actions.cancel();
		drag = null;
	}
	function arrows(event: KeyboardEvent) {
		if (!view.writable || event.isComposing) return;
		if (moving && event.key === 'Escape') {
			event.preventDefault();
			event.stopPropagation();
			cancel();
		} else if ((moving || event.altKey) && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
			event.preventDefault();
			event.stopPropagation();
			const to = (moving && drag ? drag.to : index) + (event.key === 'ArrowUp' ? -1 : 1);
			if (to < 0 || to >= items.length) return;
			if (moving && drag) drag.to = to;
			move(to, moving);
		}
	}
	function grab() {
		if (drag && moving) {
			const { to } = drag;
			drag = null;
			if (to !== index) move(to);
			else actions.cancel();
		} else drag = { to: index, revision: view.revision };
	}
</script>

<div class={['grid min-w-0 grid-cols-1', simple ? 'gap-1' : 'gap-2']} data-field-group="list" data-list-name={name} bind:this={root}>
	{#if simple}
		<div class="flex min-w-0 items-center gap-1">
			<span class="mr-auto min-w-0 font-medium wrap-anywhere">{label}</span>
			{#if items.length > 3}
				<div class="shrink-0">
					<InspectorChoice label={label + ' 순서'} value={String(index)} {options} name="list" onkeydown={arrows}
						counter={index + 1 + ' / ' + items.length} choose={(v) => choose(Number(v))} />
				</div>
			{:else if items.length > 1}
				<ToggleGroup.Root type="single" spacing={1} class="shrink-0 gap-0.5" aria-label={label + ' 순서'}
					bind:value={() => String(index), (next) => { if (next) choose(Number(next)); }}>
					{#each options as item, i (item.value)}
						<ToggleGroup.Item value={item.value} title={item.label} aria-label={item.label} onkeydown={arrows}
							class="size-6 min-w-6 px-0 text-2xs text-muted-foreground tabular-nums hover:text-foreground data-[state=on]:bg-selected data-[state=on]:font-semibold data-[state=on]:text-background [@media(hover:none)]:size-11">
							{i + 1}
						</ToggleGroup.Item>
					{/each}
				</ToggleGroup.Root>
			{/if}
			<Button size="icon-sm" variant={managing ? 'secondary' : 'ghost'} class="size-6 text-muted-foreground hover:text-foreground [@media(hover:none)]:size-11"
				title="순서 변경, 추가, 삭제" aria-label={label + ' 순서 변경, 추가, 삭제'} aria-expanded={managing}
				onclick={() => managing = !managing}><Ellipsis aria-hidden="true" /></Button>
		</div>
		{#if description}<Field.Description class="text-2xs">{description}</Field.Description>{/if}
	{:else if items.length}
		<InspectorChoice label={label + ' 순서'} {description} value={String(index)} {options} name="list" onkeydown={arrows}
			choose={(v) => choose(Number(v))} />
	{:else}
		<p class="font-medium">{label} 목록이 비어 있습니다.</p>
		{#if description}<Field.Description {id}>{description}</Field.Description>{/if}
	{/if}
	<div class="flex flex-wrap gap-1" hidden={simple && !managing}>
		<Button size="sm" variant="outline" class={touch} disabled={!view.writable || index <= 0} onclick={() => move(index - 1)}>위로</Button>
		<Button size="sm" variant="outline" class={touch} disabled={!view.writable || index >= items.length - 1} onclick={() => move(index + 1)}>아래로</Button>
		<Button size="sm" variant="outline" class={touch} disabled={!view.writable || items.length < 2}
			aria-pressed={moving} onkeydown={arrows} onblur={cancel} onclick={grab}>{moving ? '놓기' : '순서 이동'}</Button>
		{#if boxes && !adding}
			<DropdownMenu.Root>
				<DropdownMenu.Trigger>
					{#snippet child({ props })}
						<Button {...props} size="sm" variant="outline" class={touch} disabled={!view.writable} data-add-item>추가</Button>
					{/snippet}
				</DropdownMenu.Trigger>
				<DropdownMenu.Content align="start" class="w-32" collisionPadding={8} aria-label="더할 상자" onCloseAutoFocus={land}>
					{#each boxKinds as kind (kind)}
						{@const Icon = icons[kind]}
						<DropdownMenu.Item class="[@media(hover:none)]:min-h-11" disabled={!view.writable} onSelect={() => choice(kind)}>
							<Icon aria-hidden="true" />{optionName(kind)}
						</DropdownMenu.Item>
					{/each}
				</DropdownMenu.Content>
			</DropdownMenu.Root>
		{:else}
			<Button size="sm" variant="outline" class={touch} disabled={!view.writable} data-add-item
				aria-describedby={!items.length && description ? id : undefined} onclick={add}>{adding ? '취소' : '추가'}</Button>
		{/if}
		<Button size="sm" variant="ghost" class={touch} disabled={!view.writable || index < 0}
			onclick={() => write(items.filter((_, i) => index !== i), index, { remove: index })}>삭제</Button>
	</div>
	{#if moving && drag}
		<span role="status">위아래 방향키로 옮기고 Space로 놓으세요. {drag.to + 1}번째 자리</span>
	{/if}
	{#if issue}<Field.Error>{issue}</Field.Error>{/if}
	{#if adding}
		<InspectorMedia {context} label={(boxes ? optionName(adding) : label) + ' 추가'} description={field.description} kind={adding} value="" change={received} />
	{/if}
	{#if index >= 0}
		{#key slot}
			<!-- 다른 항목을 고른 순간에도 걷히기 전의 칸은 쓰던 글을 자기 항목에 저장해야 하므로, 칸을 만든 때의 번호를 쥔다. -->
			{@const own = untrack(() => index)}
			{@render children(own)}
		{/key}
	{/if}
</div>
