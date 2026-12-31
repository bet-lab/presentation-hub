<script lang="ts">
	import { tick } from 'svelte';
	import { ChevronDown, ChevronUp, ListOrdered, Plus, X } from '@lucide/svelte';
	import * as Dialog from '$hub-ui/parts/dialog/index.ts';
	import NativeSelect from '$hub-ui/parts/NativeSelect.svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Input } from '$hub-ui/ui/input/index.ts';
	import type { EditorPart } from './editor.client.ts';
	import { runWarning, type PresentationRun } from './output.client.ts';
	import { segmentRows } from './segment-list.client.ts';

	let { view, actions, restore }: EditorPart & { restore(): void } = $props();
	let open = $state(false);
	let editing = $state.raw<PresentationRun | undefined>();
	let name = $state('');
	let ids = $state<string[]>([]);
	let adding = $state('');
	let removing = $state(false);
	let notice = $state('');
	let initial = $state('');
	let discard = $state<{ next?: string } | null>(null);
	let list: HTMLOListElement;
	let picker = $state<HTMLSelectElement | null>(null);
	let cancel = $state<HTMLButtonElement | null>(null);
	const dirty = $derived(initial !== JSON.stringify([name, ids]));
	const runs = $derived(view.deck.runs ?? []);
	const rows = $derived(segmentRows(view).rows);
	const byId = $derived(new Map(rows.map(row => [row.id, row])));
	const selected = $derived(new Set(ids));
	const available = $derived(rows.filter(row => !selected.has(row.id)));
	const tooLong = $derived.by(() => {
		if (!open || !ids.length) return '';
		const id = editing?.id ?? 'new';
		return runWarning({ ...view.deck, runs: [{ id, name, segments: ids }] }, id);
	});
	const stale = $derived(editing && JSON.stringify(runs.find(run => run.id === editing?.id)) !== JSON.stringify(editing));
	const duplicate = $derived(name.trim() === '전체 슬라이드' || runs.some(run => run.id !== editing?.id && run.name.trim() === name.trim()));
	const touch = '[@media(hover:none)]:size-11';
	const title = (id: string) => byId.get(id)?.title ?? '삭제된 슬라이드';

	export function show(run?: PresentationRun) {
		editing = run;
		name = run?.name ?? '';
		ids = run ? [...run.segments] : rows.filter(row => view.chosen.includes(row.id)).map(row => row.id);
		adding = notice = '';
		initial = JSON.stringify([name, ids]);
		discard = null;
		removing = false;
		open = true;
	}

	function leave(next?: string) {
		if (next) show(runs.find(row => row.id === next));
		else open = false;
	}

	async function ask(next?: string) {
		if (!dirty) return leave(next);
		removing = false;
		discard = { next };
		await tick();
		cancel?.focus();
	}

	async function focusRow(at: number, preferred: number) {
		await tick();
		const buttons = list.children[at]?.querySelectorAll('button');
		if (!ids.length) picker?.focus();
		else if (buttons?.[preferred] && !buttons[preferred].disabled) buttons[preferred].focus();
		else list.children[at]?.querySelector<HTMLButtonElement>('button:enabled')?.focus();
	}

	function remove(at: number) {
		const [id] = ids.splice(at, 1);
		notice = title(id) + ' 슬라이드를 구성에서 뺐습니다.';
		void focusRow(Math.min(at, ids.length - 1), 2);
	}

	function move(at: number, step: number) {
		const [id] = ids.splice(at, 1);
		ids.splice(at + step, 0, id);
		void focusRow(at + step, step < 0 ? 0 : 1);
		notice = title(id) + ' · ' + (at + step + 1) + '번째로 옮겼습니다.';
	}

	function commit(remove = false) {
		if ((!remove && tooLong) || !view.writable || stale || actions.current().deck !== view.deck) return;
		const run = { id: editing?.id ?? crypto.randomUUID(), name: name.trim(), segments: [...ids] };
		const next = editing ? runs.flatMap(item => item.id !== run.id ? [item] : remove ? [] : [run]) : [...runs, run];
		if (actions.commit({ kind: 'setDeck', runs: next.length ? next : null })) open = false;
	}
</script>

<Dialog.Root bind:open={() => open, value => { if (!value) void ask(); }}>
	<Dialog.Content class="max-h-[90dvh] overflow-y-auto sm:max-w-[29rem]" data-run-editor
		onEscapeKeydown={event => {
			if (discard || dirty) {
				event.preventDefault();
				if (discard) discard = null;
				else void ask();
			}
		}}
		onCloseAutoFocus={event => { event.preventDefault(); restore(); }}>
		<Dialog.Header>
			<Dialog.Title class="flex items-center gap-2"><ListOrdered class="size-5 text-selected" aria-hidden="true" />{editing ? '발표 구성 편집' : '발표 구성으로 저장'}</Dialog.Title>
			<Dialog.Description>원본 슬라이드의 내용과 노트를 함께 씁니다.</Dialog.Description>
		</Dialog.Header>
		{#if editing && runs.length > 1}
			<NativeSelect aria-label="편집할 발표 구성" value={editing.id} onchange={event => {
				const id = event.currentTarget.value;
				event.currentTarget.value = editing?.id ?? '';
				void ask(id);
			}}>
				{#each runs as run (run.id)}<option value={run.id}>{run.name}</option>{/each}
			</NativeSelect>
		{/if}
		<label class="grid gap-2 font-medium">구성 이름<Input bind:value={name} /></label>
		{#if duplicate}<p role="alert" class="text-warning">이미 쓰는 이름입니다. 다른 이름을 적어 주세요.</p>{/if}
		<div class="grid min-w-0 gap-2">
			<p class="font-semibold">발표 순서 · {ids.length}장</p>
			<ol bind:this={list} class="max-h-[36dvh] divide-y overflow-y-auto rounded-lg border">
				{#each ids as id, at (id)}
					<li class="flex items-center gap-1 px-2 py-1">
						<span class="w-6 shrink-0 text-center text-muted-foreground tabular-nums">{at + 1}</span>
						<span class="flex min-w-0 grow flex-wrap items-baseline gap-x-2">
							<span class="min-w-0 wrap-anywhere">{title(id)}</span>
							{#if byId.get(id)?.segment.skip}<span class="shrink-0 text-warning">제외</span>{/if}
						</span>
						<Button variant="ghost" size="icon" class={touch} aria-label={title(id) + ' 위로'} disabled={!at} onclick={() => move(at, -1)}><ChevronUp /></Button>
						<Button variant="ghost" size="icon" class={touch} aria-label={title(id) + ' 아래로'} disabled={at === ids.length - 1} onclick={() => move(at, 1)}><ChevronDown /></Button>
						<Button variant="ghost" size="icon" class={touch} aria-label={title(id) + ' 구성에서 빼기'} onclick={() => remove(at)}><X /></Button>
					</li>
				{:else}
					<li class="p-3 text-muted-foreground">발표할 슬라이드를 추가하세요.</li>
				{/each}
			</ol>
			<p role="status" class="sr-only">{notice}</p>
			{#if available.length}
				<div class="flex gap-2">
					<NativeSelect bind:ref={picker} class="grow" aria-label="추가할 슬라이드" bind:value={adding}>
						<option value="">슬라이드 선택</option>
						{#each available as row (row.id)}<option value={row.id}>{row.index + 1}. {row.title}{row.segment.skip ? ' · 제외' : ''}</option>{/each}
					</NativeSelect>
					<Button variant="outline" disabled={!adding || !byId.has(adding) || selected.has(adding)} onclick={() => { ids.push(adding); adding = ''; }}><Plus />추가</Button>
				</div>
			{/if}
		</div>
		{#if tooLong && !discard && !removing}<p role="alert" class="break-keep text-warning">{tooLong}</p>{/if}
		{#if discard}
			<p role="alert">저장하지 않은 발표 구성의 변경 사항을 버릴까요?</p>
			<Dialog.Footer>
				<Button variant="outline" bind:ref={cancel} onclick={() => discard = null}>계속 편집</Button>
				<Button variant="destructive" onclick={() => leave(discard?.next)}>변경 사항 버리기</Button>
			</Dialog.Footer>
		{:else if stale}
			<p role="alert" class="text-warning">그사이 발표 구성이 바뀌었습니다. 창을 닫고 다시 열어 주세요.</p>
		{:else if removing}
			<p class="wrap-anywhere">「{editing?.name}」 구성을 삭제할까요? 슬라이드는 그대로 남습니다. 편집기에서 되돌릴 수 있습니다.</p>
			<Dialog.Footer>
				<Button variant="ghost" onclick={() => removing = false}>취소</Button>
				<Button variant="destructive" disabled={!view.writable} onclick={() => commit(true)}>삭제</Button>
			</Dialog.Footer>
		{:else}
			<div class="flex items-center justify-end gap-2 border-t pt-3">
				{#if editing}<Button variant="ghost" class="mr-auto text-destructive" disabled={!view.writable} onclick={() => removing = true}>구성 삭제</Button>{/if}
				<Button disabled={!view.writable || !name.trim() || duplicate || !!tooLong || !ids.length} onclick={() => commit()}>구성 저장</Button>
			</div>
		{/if}
	</Dialog.Content>
</Dialog.Root>
