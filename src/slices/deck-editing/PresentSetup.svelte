<!-- 저장본은 준비창에서 확인한 판만, 편집본은 명시적으로 고른 경우에만 연다. -->
<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import { Check, ChevronDown, Keyboard, MonitorPlay, Play, RotateCw } from '@lucide/svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Input } from '$hub-ui/ui/input/index.ts';
	import * as Dialog from '$hub-ui/parts/dialog/index.ts';
	import NativeSelect from '$hub-ui/parts/NativeSelect.svelte';
	import ToggleButton from '$hub-ui/parts/ToggleButton.svelte';
	import { presentKeys } from './present-keys.svelte.ts';
	import type { EditorActions } from './editor.client.ts';
	import type { EditorSnapshot } from './editor-session.client.ts';
	import { ALL_SKIPPED, EMPTY_RUN, MISSING_RUN, outputDeck, runCount, runWarning } from './output.client.ts';
	import { CHANGED_SOURCE, MISSING_PLACE, openPresent, presentationCount, presentPlace, readSavedSource, type SavedSource } from './present-link.client.ts';

	let { snapshot, actions, pause }: { snapshot: EditorSnapshot; actions: EditorActions; pause(): void } = $props();
	const keys = presentKeys();
	const uid = $props.id();
	let open = $state(false);
	let source = $state<'saved' | 'working'>('saved');
	let run = $state('');
	let here = $state(false);
	let loop = $state(false);
	let seconds = $state(5);
	const invalidTime = $derived(loop && !(seconds > 0 && Number.isFinite(seconds * 1000)));
	let help = $state(false);
	let saved = $state.raw<SavedSource | null>(null);
	let checkedAt = $state<string | null>(null);
	let checking = $state(false);
	let starting = $state(false);
	let failure = $state('');
	let notice = $state('');
	let lifetime: AbortController | undefined;
	const view = $derived(snapshot.view);
	const save = $derived(snapshot.save);
	const edited = $derived(save.pending > 0 || save.conflict !== null);
	const status = $derived(save.conflict !== null ? '저장 충돌' : save.error ? '저장 실패' :
		save.gathering || save.label !== '저장 중' ? '미저장' : '저장 중');
	const working = $derived(edited && source === 'working');
	const blocked = $derived(view?.peek ? '이력을 보고 있습니다. 지금 덱으로 돌아온 뒤 발표하세요.' :
		!view || (!edited && !view.deck.segments.length) ? '슬라이드가 없어 발표할 수 없습니다.' : '');
	const place = $derived(here && view && (working || saved) ? presentPlace(view, working ? undefined : saved?.deck, run) : null);
	const deck = $derived(view?.deck);
	const count = $derived(deck && presentationCount(deck));
	const savedCount = $derived(saved ? presentationCount(saved.deck) : failure === ALL_SKIPPED && !edited ? count : '');
	const selected = $derived(working || (!edited && failure === ALL_SKIPPED) ? deck : saved?.deck);
	const missing = $derived(!!run && !!selected && !selected.runs?.some(row => row.id === run));
	const empty = $derived(!!run && !!selected && !outputDeck(selected, run).segments.length);
	const tooLong = $derived(selected && runWarning(selected, run));
	const none = $derived(empty || (working ? !!count && deck?.segments.every((row) => row.skip) : failure === ALL_SKIPPED));
	const retry = $derived(!working && !!failure && !none);
	const option = 'flex min-w-0 cursor-pointer items-start gap-2.5 rounded-xl border p-3 has-checked:border-selected has-checked:bg-selected/5 has-focus-visible:ring-2 has-focus-visible:ring-ring';
	const toggle = 'aria-pressed:bg-background aria-pressed:font-semibold aria-pressed:shadow-xs';

	// 준비창을 띄운 사이 이 탭의 저장이 끝났으면 그 전에 확인했던 판으로 시작하지 않는다.
	$effect(() => {
		if (!open || starting) return;
		if (!edited) source = 'saved';
		const tag = view?.savedTag;
		if (checking || !tag || tag === saved?.tag || tag === checkedAt) return;
		// 이 탭의 저장만 자동으로 확인한다. 확인 도중 바깥에서 다시 저장하면 사람이 확인한다.
		if (tag === snapshot.savedHere) {
			untrack(() => void check(tag));
		} else if (saved || failure === ALL_SKIPPED) {
			saved = null;
			failure = CHANGED_SOURCE;
		}
	});

	async function check(expectedTag?: string) {
		const signal = lifetime?.signal;
		if (!signal || checking || blocked) return;
		checking = true;
		failure = notice = '';
		const current = actions.current();
		checkedAt = current.savedTag;
		saved = null;
		const result = await readSavedSource(current, signal, fetch, expectedTag);
		if (signal.aborted) return;
		checking = false;
		if (typeof result === 'string') failure = result;
		else saved = result;
	}

	function change(next: boolean) {
		lifetime?.abort();
		open = next;
		if (!next) return;
		pause();
		lifetime = new AbortController();
		source = 'saved';
		run = '';
		saved = null;
		here = help = checking = starting = loop = false;
		seconds = 5;
		notice = failure = '';
		void check();
	}
	export function fromHere(current = true) {
		change(true);
		here = current;
		if (edited) source = 'working';
	}
	onDestroy(() => lifetime?.abort());

	async function start() {
		const signal = lifetime?.signal;
		const chosen = working ? 'working' : saved;
		if (!signal || !chosen || blocked || invalidTime || none || tooLong || starting || (here && !place)) return;
		starting = true;
		notice = '';
		const { current, presentCopy } = actions;
		const opened = await openPresent({ current, presentCopy, notify(message) {
			if (chosen === 'working') notice = message;
			else failure = message;
		} }, here ? 'here' : 'start', undefined, { source: chosen, signal, loop: loop ? seconds : undefined, run: selected?.runs ? run : undefined });
		if (signal.aborted) return;
		starting = false;
		if (opened) change(false);
	}
</script>

<Dialog.Root {open} onOpenChange={change}>
	{#if count}<span class="shrink-0 text-2xs text-muted-foreground tabular-nums" data-present-count>{count}</span>{/if}
	<Dialog.Trigger class="touch-target shrink-0 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted">발표 준비</Dialog.Trigger>
	<Dialog.Content class="max-h-[90dvh] overflow-y-auto sm:max-w-[27rem] sm:p-5" data-present-setup>
		<Dialog.Header>
			<Dialog.Title class="flex items-center gap-2"><MonitorPlay class="size-5 text-selected" aria-hidden="true" />발표 준비</Dialog.Title>
			<Dialog.Description class="sr-only">고른 내용을 새 탭에서 엽니다. 이미 열어 둔 발표는 그대로 유지됩니다.</Dialog.Description>
		</Dialog.Header>
		{#if blocked}
			<p role="status" class="text-warning">{blocked}</p>
		{:else}
			<fieldset class="grid min-w-0 gap-2" disabled={starting}>
				<legend class="mb-2 font-semibold">발표할 내용</legend>
				<label class={option}>
					<input type="radio" name={uid + '-source'} class="mt-0.5 size-4 shrink-0 accent-selected" checked={!working}
						onchange={() => { source = 'saved'; run = ''; notice = ''; }} />
					<span class="grid min-w-0 grow gap-1">
						<span class="flex flex-wrap items-center justify-between gap-1">
							<strong class={{ 'text-selected': !working }}>마지막 저장본</strong>
							{#if !edited && saved && !failure}
								<span class="flex items-center gap-1 text-2xs text-selected"><Check class="size-3.5" aria-hidden="true" />저장됨</span>
							{/if}
						</span>
						<span class="wrap-anywhere text-2xs text-muted-foreground" role="status">{checking ? '저장본 확인 중…' : failure === ALL_SKIPPED ? '발표할 슬라이드 없음' : saved?.deck.title ?? '확인 불가'}</span>
						{#if savedCount && !run && !selected?.runs?.length}<span class="text-2xs tabular-nums">{savedCount}</span>{/if}
					</span>
				</label>
				{#if edited}
					<label class={option}>
						<input type="radio" name={uid + '-source'} class="mt-0.5 size-4 shrink-0 accent-selected" checked={working} disabled={!view?.deck.segments.length}
							onchange={() => { source = 'working'; run = ''; notice = ''; }} />
						<span class="grid min-w-0 grow gap-1">
							<span class="flex flex-wrap items-center justify-between gap-1">
								<strong class={{ 'text-selected': working }}>현재 편집본</strong>
								<span class={['rounded-md px-1.5 py-0.5 text-3xs font-semibold', save.conflict !== null || save.error ?
									'bg-destructive/10 text-destructive' : 'bg-warning/10 text-warning']}>{status}</span>
							</span>
							<span class="wrap-anywhere text-2xs text-muted-foreground">{view?.deck.segments.length ? view.deck.title : '슬라이드 없음'}</span>
							{#if count && !run && !selected?.runs?.length}<span class="text-2xs tabular-nums">{count}</span>{/if}
						</span>
					</label>
				{/if}
			</fieldset>
			{#if selected && (selected.runs?.length || missing)}
				<div class="grid min-w-0 gap-2" data-run-picker>
					<label class="grid min-w-0 gap-2 font-semibold">발표 구성
						<NativeSelect bind:value={run} disabled={starting}>
							<option value="">전체 슬라이드</option>
							{#if missing}<option value={run} disabled>삭제된 구성</option>{/if}
							{#each selected.runs ?? [] as item (item.id)}<option value={item.id}>{item.name}</option>{/each}
						</NativeSelect>
					</label>
					{#if !missing}<p class="tabular-nums" role="status">{runCount(selected, run)}</p>{/if}
				</div>
			{/if}
			{#if none}
				<p role="alert" class="text-warning">{missing ? MISSING_RUN : empty ? EMPTY_RUN : ALL_SKIPPED}</p>
			{:else if tooLong}
				<p role="alert" class="text-warning break-keep">{tooLong}</p>
			{:else if working}
				<p role="status" class="rounded-md bg-warning/10 p-2 text-warning">저장하지 않은 수정 사항도 청중에게 보입니다.</p>
			{:else if failure}
				<p role="alert" class="wrap-anywhere text-warning">{failure}</p>
			{/if}
			{#if notice}<p role="alert" class="wrap-anywhere text-warning">{notice}</p>{/if}
			<div class="grid gap-1">
				<div class="flex flex-wrap items-center justify-between gap-2">
					<span class="font-semibold">시작 위치</span>
					<div role="group" aria-label="시작 위치" class="flex gap-0.5 rounded-lg bg-muted p-0.5">
						<ToggleButton variant="ghost" class={toggle} pressed={!here} disabled={starting} onclick={() => here = false}>처음부터</ToggleButton>
						<ToggleButton variant="ghost" class={toggle} pressed={here} disabled={starting} onclick={() => here = true}>현재 장면</ToggleButton>
					</div>
				</div>
				{#if place}
					{#if place.guidance}<p role="status" class="wrap-anywhere break-keep">{place.guidance}</p>{/if}
					<p role="status" class="text-right text-2xs tabular-nums text-muted-foreground">슬라이드 {place.slide} / {place.slides} · 장면 {place.scene} / {place.scenes}</p>
				{:else if here && run && selected && !none}
					<p role="status" class="text-warning">현재 슬라이드나 장면이 이 구성에 없습니다. 처음부터 시작하세요.</p>
				{:else if here && !working && saved && !failure && !none}
					<p role="status" class="text-warning">{MISSING_PLACE}</p>
				{/if}
			</div>
			<div class="grid gap-1" data-loop-setup>
				<div class="flex flex-wrap items-center justify-between gap-2">
					<label class="flex min-h-7 cursor-pointer items-center gap-2 font-semibold pointer-coarse:min-h-11">
						<input type="checkbox" class="size-4 accent-selected" bind:checked={loop} disabled={starting} />
						자동 반복
					</label>
					{#if loop}
						<label class="flex items-center gap-2">기본 표시 시간
							<Input type="number" class="w-20 tabular-nums pointer-coarse:h-11" aria-label="기본 표시 시간(초)" min="0" step="any"
								bind:value={seconds} aria-invalid={invalidTime} disabled={starting} required />초
						</label>
					{/if}
				</div>
				{#if invalidTime}
					<p role="alert" class="text-warning">기본 표시 시간을 0초보다 길게 입력하세요.</p>
				{:else if loop}
					<p class="text-2xs text-muted-foreground">발표 화면의 단추나 K로 일시정지하고 X로 끝냅니다.</p>
				{/if}
			</div>
		{/if}
		<div class="flex flex-wrap items-center justify-between gap-2 border-t pt-4">
			<Button variant="ghost" class="gap-1 px-1 text-muted-foreground" aria-expanded={help} aria-controls={uid + '-help'} onclick={() => help = !help}>
				<Keyboard aria-hidden="true" />발표 단축키<ChevronDown class={help ? 'rotate-180' : ''} aria-hidden="true" />
			</Button>
			{#if retry && !blocked}
				<Button onclick={() => void check()} disabled={starting || checking}><RotateCw aria-hidden="true" />저장본 다시 확인</Button>
			{:else}
				<Button class="gap-1.5" disabled={!!blocked || invalidTime || none || !!tooLong || starting || (!working && !saved) || (here && !place)} onclick={() => void start()}>
					<Play class="fill-current" aria-hidden="true" />{starting ? '발표 여는 중…' : working ? '편집본으로 발표' : '저장본으로 발표'}
				</Button>
			{/if}
		</div>
		<div id={uid + '-help'} hidden={!help} class="space-y-2 rounded-md bg-muted p-3 break-keep text-pretty">
			{#if snapshot.savedAt}<p>이 탭의 마지막 저장 · {new Date(snapshot.savedAt).toLocaleTimeString('ko-KR')}</p>{/if}
			<p>화면을 확장하고 새 발표 탭을 청중 화면으로 옮기세요. 이미 열어 둔 발표는 그대로 유지됩니다.</p>
			<p>발표 탭에서 <kbd>{keys.presenter}</kbd>로 발표자 창을 엽니다. 창이 열리지 않으면 팝업을 허용하세요. 발표자 창에서 <kbd>{keys.help}</kbd>를 누르면 두 창의 단축키를 볼 수 있습니다.</p>
			<p>발표 탭에서 <kbd>{keys.fullscreen}</kbd>로 전체화면을 켜고 끕니다. <kbd>{keys.enter}</kbd>는 전체화면을 켜기만 합니다. 두 창 모두 <kbd>{keys.enter}</kbd>로 새로고침되지 않습니다.</p>
			<p>좌우 방향키로 장면을 넘깁니다. 첫 넘김에 시계가 시작됩니다. 첫 장부터 재려면 발표자 창에서 ‘재기 시작’을 누르세요.</p>
		</div>
	</Dialog.Content>
</Dialog.Root>
