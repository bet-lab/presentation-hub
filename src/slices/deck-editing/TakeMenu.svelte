<!-- 버전 하나의 메뉴와, 이름과 메모를 적는 창. -->
<script lang="ts">
	import Ellipsis from '@lucide/svelte/icons/ellipsis';
	import Pencil from '@lucide/svelte/icons/pencil';
	import Trash from '@lucide/svelte/icons/trash-2';
	import Ungroup from '@lucide/svelte/icons/ungroup';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as Dialog from '$hub-ui/ui/dialog/index.ts';
	import * as DropdownMenu from '$hub-ui/ui/dropdown-menu/index.ts';
	import { Input } from '$hub-ui/ui/input/index.ts';
	import { Label } from '$hub-ui/ui/label/index.ts';
	import { Textarea } from '$hub-ui/ui/textarea/index.ts';
	import { showResult } from '$hub-ui/parts/result-toast.ts';
	import type { EditorPart } from './editor.client.ts';
	import type { SegmentJson, TakeJson } from './format.wire.ts';
	import { takeOut } from './segment-merge.svelte.ts';
	import { numbers, pairNames, planRemoval, removeAll } from './take-removal.client.ts';
	import { undrawable, unready } from './take-view.client.ts';
	import type { TakeAt } from './takes.client.ts';

	let { view, actions, segment, take, class: className = '', removed }: EditorPart & {
		segment: SegmentJson; take: TakeJson; class?: string;
		/** 이 버전을 지웠다. 메뉴의 단추도 없어지므로 초점을 옮긴다 */
		removed(): void;
	} = $props();
	const uid = $props.id();
	/** 이 버전을 슬라이드로 꺼낼 수 없는 까닭 */
	const stuck = $derived(take.use ? '쓰는 버전은 꺼낼 수 없습니다. 다른 버전으로 바꾼 뒤에 꺼내세요.' : unready(view.generation, take));
	let open = $state(false);
	let name = $state('');
	let why = $state('');
	/** 창을 열 때의 글. 손대지 않은 칸은 그사이 다른 곳에서 바뀐 값을 둔다 */
	let first = { name: '', why: '' };

	const gone = $derived([{ segment: segment.id, take: take.id }]);
	/** 삭제하면 짝에 생기는 일 */
	function effect(next: TakeAt[]) {
		const row = planRemoval(view, { gone, next }).rows.get(segment.id);
		return [
			...row?.with.length ? [`${numbers(row.with)}도 함께 바뀝니다`] : [],
			...row?.split.length ? [`${pairNames(row.split)} 버전은 짝 없이 남습니다`] : []
		];
	}
	/** 쓰는 버전을 삭제할 때 대신 쓸 수 있는 버전 */
	const others = $derived(take.use ? (segment.takes ?? []).filter(({ use }) => !use).map((row) => ({ id: row.id, name: row.name, why: undrawable(view, segment, row) })) : []);
	const remove = (next: TakeAt[]) => removeAll({ view, actions }, { gone, next }, {
		done: removed, stale: () => showResult('그사이 덱이 바뀌어 삭제하지 않았습니다. 다시 확인하세요.', { id: 'take-removal' })
	});

	function edit() {
		name = take.name;
		why = take.why ?? '';
		first = { name, why };
		open = true;
	}

	function save(event: SubmitEvent) {
		event.preventDefault();
		if (!name.trim()) return;
		const label = { ...(name.trim() !== first.name && { name: name.trim() }), ...(why.trim() !== first.why && { why: why.trim() }) };
		if (Object.keys(label).length) actions.commit({ kind: 'labelTake', id: segment.id, take: take.id, ...label });
		open = false;
	}
</script>

{#snippet named(name: string, effect: string[])}
	<span class="grid min-w-0"><span class="truncate">{name}</span>{#each effect as line (line)}<span class="text-muted-foreground">{line}</span>{/each}</span>
{/snippet}

<DropdownMenu.Root>
	<DropdownMenu.Trigger class={'more grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-background hover:text-foreground aria-expanded:bg-background [@media(hover:none)]:size-11 ' + className}
		aria-label={take.name + ' 메뉴'} title="버전 메뉴" data-take-menu><Ellipsis size={14} aria-hidden="true" /></DropdownMenu.Trigger>
	<DropdownMenu.Content align="end" class="w-44" collisionPadding={8}>
		<DropdownMenu.Item disabled={!view.writable} onSelect={edit}><Pencil aria-hidden="true" />이름과 메모…</DropdownMenu.Item>
		<DropdownMenu.Item class="data-disabled:pointer-events-auto" disabled={!view.writable || stuck !== null} title={stuck ?? '이 버전을 바로 뒤의 새 슬라이드로 옮깁니다'}
			onSelect={() => { if (takeOut({ actions }, segment.id, take.id)) removed(); }} data-take-out><Ungroup aria-hidden="true" />슬라이드로 꺼내기</DropdownMenu.Item>
		<DropdownMenu.Separator />
		{#if take.use}
			<DropdownMenu.Group>
				<DropdownMenu.GroupHeading>삭제하고 대신 쓸 버전</DropdownMenu.GroupHeading>
				{#each others as { id, name, why } (id)}
					{@const next = [{ segment: segment.id, take: id }]}
					<DropdownMenu.Item class="items-start" disabled={!view.writable || why !== null} title={why ?? undefined} onSelect={() => remove(next)}>
						<Trash aria-hidden="true" class="mt-[3px] text-destructive" />{@render named(name, why === null ? effect(next) : [])}
					</DropdownMenu.Item>
				{/each}
			</DropdownMenu.Group>
		{:else}
			<DropdownMenu.Item variant="destructive" class="items-start" disabled={!view.writable} onSelect={() => remove([])}><Trash aria-hidden="true" class="mt-[3px]" />{@render named('이 버전 삭제', effect([]))}</DropdownMenu.Item>
		{/if}
	</DropdownMenu.Content>
</DropdownMenu.Root>

<Dialog.Root bind:open>
	<Dialog.Content class="sm:max-w-md">
		<Dialog.Header><Dialog.Title>이름과 메모</Dialog.Title></Dialog.Header>
		<form class="grid gap-3" onsubmit={save}>
			<div class="grid gap-1.5">
				<Label for={uid + '-name'}>이름</Label>
				<Input id={uid + '-name'} bind:value={name} maxlength={60} required />
			</div>
			<div class="grid gap-1.5">
				<Label for={uid + '-why'}>메모</Label>
				<Textarea id={uid + '-why'} bind:value={why} rows={3} placeholder="고르거나 고르지 않은 까닭" />
			</div>
			<Dialog.Footer>
				<Button variant="outline" onclick={() => { open = false; }}>취소</Button>
				<Button type="submit" disabled={!name.trim()}>적기</Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
