<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as Dialog from '$hub-ui/ui/dialog/index.ts';
	import * as Field from '$hub-ui/ui/field/index.ts';
	import type { EditorView } from './editor.client.ts';
	import { compatible, sameSelection, type Change, type FieldPath, type InspectorContext, type MediaKind } from './inspector.client.ts';
	import type { InspectorAsset } from './inspector.wire.ts';
	import { typesFor } from './media-kinds.client.ts';
	import type { CropItem } from './picture-crop.client.ts';
	import PictureCrop from './PictureCrop.svelte';
	import { pastedFiles } from './picture-insert.client.ts';
	import { CHANGED, type Choice, type Taken } from './picture-turns.client.ts';

	let { context, label, kind, value, path, change, description, crop }: {
		context: InspectorContext; label: string; kind: MediaKind; value: string; description?: string | null;
		/** 이 칸의 자리. 새 항목을 만드는 칸이면 없고, 그때는 change 가 고른 것을 받는다 */
		path?: FieldPath; change?: Change;
		/** 그림과 함께 구도를 담은 묶음 */
		crop?: CropItem | null;
	} = $props();
	const { view, actions } = $derived(context);
	let cutter = $state<ReturnType<typeof PictureCrop>>();
	const id = $props.id();
	const described = $derived(description ? id + '-description' : undefined);
	const choices = $derived(compatible(context.library?.assets ?? [], kind, view.asset));
	const accept = $derived(actions.formats && typesFor(kind, actions.formats).join(','));
	let fileInput = $state<HTMLInputElement>();
	let picker: EditorView | undefined;
	/** 이 칸에서 마지막으로 고른 것 */
	let taken: Taken | undefined;
	/** 파일을 읽는 중이다 */
	let reading = $state(false);
	let gone = false;
	let local = $state.raw<{ ref: string; url: string; video: boolean } | null>(null);
	let issue = $state('');
	let hovering = $state(false);
	let open = $state(false);
	let trigger = $state<HTMLButtonElement | null>(null);
	let start = $state.raw<EditorView | null>(null);
	let chosen = $state.raw<InspectorAsset | null>(null);
	const available = $derived(choices.find((row) => row.id === chosen?.id && row.ref === chosen.ref && row.kind === chosen.kind));
	const stale = $derived(!start || !sameSelection(start, view) || start.library !== view.library);
	const current = $derived(choices.find((item) => item.ref === value));
	const video = $derived(local?.ref === value ? local.video : kind === 'video' || current?.kind === 'video');
	const url = (ref: string) => '/media/' + ref.slice(6);
	const source = $derived(local?.ref === value ? local.url : url(value));

	/** 고른 것을 편집기의 차례에 맡긴다. 속성에서 이 칸이 사라져도 고른 자리에 들어가고, 넣지 못한 까닭은 그때 무대에 적는다 */
	function take(source: Choice['source'], from: EditorView): Taken {
		issue = '';
		reading = 'file' in source;
		// 읽을 것이 없으면 take 가 돌아오기 전에 끝난다
		let mine: Taken | undefined;
		const done = () => { if (taken === mine) reading = false; };
		mine = context.turns.take({
			path, spot: id, replaces: true, source, start: from, read: done,
			place: (ref) => change?.(ref) ?? CHANGED,
			ask(ref, show) {
				if (gone || !cutter) return false;
				void cutter.show(ref, show);
				return true;
			},
			tell(reason) {
				if (gone) actions.notify(reason);
				else issue = reason;
			}
		});
		taken = mine;
		void mine.done.then(done);
		return mine;
	}
	export function cancel() {
		taken?.cancel();
		reading = false;
	}
	/** 다시 고르려고 창을 열면 읽던 것은 넣지 않는다 */
	function giveUp() {
		taken?.refuse('파일 선택을 취소했습니다.');
		reading = false;
	}
	function escape(event: KeyboardEvent) {
		if (!reading || event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
		if (event.target instanceof Element && event.target.closest('[role="dialog"], [aria-expanded="true"]')) return;
		event.preventDefault();
		cancel();
	}
	onDestroy(() => {
		gone = true;
		// 새 항목을 만드는 칸은 받을 곳이 함께 사라진다
		if (!path) taken?.refuse(CHANGED);
	});
	// 저장하기 전에는 서버에 없는 파일이다. 다른 구간에 갔다 와서 칸이 새로 생겨도 이 탭의 파일로 보인다.
	$effect.pre(() => {
		const file = actions.unsent(value);
		if (!file) return;
		const url = URL.createObjectURL(file);
		local = { ref: value, url, video: file.type.startsWith('video/') };
		return () => { URL.revokeObjectURL(url); local = null; };
	});

	function upload(file?: File, origin = view) {
		if (file) take({ file, kind }, origin);
	}
	function drop(event: DragEvent) {
		event.preventDefault();
		event.stopPropagation();
		hovering = false;
		if (!view.writable) return;
		if (event.dataTransfer?.files.length !== 1) { issue = '파일 한 개를 놓으세요.'; return; }
		upload(event.dataTransfer.files[0]);
	}
	/** 초점이 이 칸에 있으면 무대가 정하는 칸이 아니라 여기에 넣는다. */
	function paste(event: ClipboardEvent) {
		const files = view.writable && event.clipboardData ? pastedFiles(event.clipboardData) : null;
		if (!files) return;
		event.preventDefault();
		if (files.length === 1) upload(files[0]);
		else issue = '파일을 하나씩 붙여넣으세요.';
	}
	function toggle(next: boolean) {
		open = next;
		if (open) {
			start = view;
			issue = '';
			giveUp();
			chosen = choices.find((row) => row.id === view.asset) ?? current ?? null;
		}
	}
	function confirm() {
		const now = actions.current();
		if (!start || !available || stale || !sameSelection(start, now) || start.library !== now.library) return;
		if (available.ref === value || take({ ref: available.ref }, start).outcome?.kind !== 'refused') {
			// 이 칸에서 확정한 변경도 편집 판을 올린다. 복귀할 때는 확정 직후의 판과 비교한다.
			start = actions.current();
			open = false;
		}
	}
	function restoreFocus(event: Event) {
		// WebKit은 마우스로 누른 단추에 초점을 주지 않아 열기 전 초점만으로는 돌아갈 곳을 알 수 없다.
		event.preventDefault();
		const opener = trigger;
		const target = start;
		void tick().then(() => {
			if (open || !opener?.isConnected || opener.disabled || !target || !sameSelection(target, actions.current())) return;
			opener.focus({ preventScroll: true });
		});
	}
</script>

<svelte:window onkeydown={escape} />

<Field.Field class="gap-2" aria-labelledby={id} aria-describedby={described} data-field-group="media">
	<Field.Title id={id}>{label}</Field.Title>
	{#if description}<Field.Description id={described}>{description}</Field.Description>{/if}
	<input hidden type="file" {accept} disabled={!view.writable} bind:this={fileInput}
		onchange={(event) => { upload(event.currentTarget.files?.[0], picker); picker = undefined; event.currentTarget.value = ''; }} />
	<Button variant="outline" class="h-auto w-full flex-wrap gap-2 border-dashed px-2 py-2 whitespace-normal data-[hover=true]:bg-accent"
		disabled={!view.writable} data-drop-zone data-hover={hovering} aria-describedby={described}
		onclick={() => { giveUp(); picker = view; fileInput?.click(); }} ondragover={(event) => { event.preventDefault(); hovering = true; }}
		ondragleave={() => hovering = false} ondrop={drop} onpaste={paste}>
		{#if value}
			{#if video}
				<video class="h-12 w-20 rounded-sm object-contain" src={source} muted playsinline preload="metadata" aria-hidden="true"></video>
			{:else}
				<img class="h-12 w-20 rounded-sm object-contain" src={source} alt="" />
			{/if}
		{/if}
		<span class="sr-only">{label}</span>
		<span class="grid gap-1">파일 선택<span class="text-2xs font-normal text-muted-foreground">여기에 파일 놓기</span></span>
	</Button>
	{#if reading}
		<div class="flex items-center justify-between gap-2">
			<span role="status">파일 확인 중</span>
			<Button size="sm" variant="outline" onclick={cancel}>취소</Button>
		</div>
	{/if}
	<Dialog.Root bind:open={() => open, toggle}>
		<Dialog.Trigger bind:ref={trigger} class="min-h-8 w-full rounded-md border bg-background font-medium hover:bg-accent focus-visible:ring-2 [@media(hover:none)]:min-h-11"
			disabled={!view.writable || !context.library}>애셋 선택</Dialog.Trigger>
		<Dialog.Content onCloseAutoFocus={restoreFocus} showCloseButton={false} class="max-h-[90dvh] grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-lg">
			<Dialog.Header>
				<Dialog.Title>{label} 애셋 선택</Dialog.Title>
				<Dialog.Description>이 칸에 넣을 애셋을 고르세요.</Dialog.Description>
			</Dialog.Header>
			<div class="grid min-h-0 grid-cols-2 content-start gap-2 overflow-y-auto p-1">
				{#each choices as row (row.id)}
					<button type="button" class="grid content-start gap-1 rounded-md border p-2 text-left hover:bg-accent focus-visible:ring-2 aria-pressed:ring-2 aria-pressed:ring-primary"
						aria-pressed={row.id === available?.id} disabled={stale} onclick={() => chosen = row}>
						{#if row.kind === 'video'}
							<video class="aspect-video w-full object-contain" src={url(row.ref)} muted playsinline preload="metadata" aria-hidden="true"></video>
						{:else}
							<img class="aspect-video w-full object-contain" src={url(row.ref)} loading="lazy" alt="" />
						{/if}
						<strong>{row.title}</strong>
						<span class="text-2xs text-muted-foreground">출처 · {row.source}</span>
						<span class="text-2xs text-muted-foreground">{[row.rights.license, row.rights.note].filter(Boolean).join(' · ')}</span>
					</button>
				{:else}
					<p class="col-span-2 py-3">이 칸에 맞는 애셋이 없습니다.</p>
				{/each}
			</div>
			<div class="grid gap-2">
				{#if stale || (chosen && !available)}
					<p role="status">목록이나 편집 중인 칸이 바뀌었습니다. 닫고 다시 고르세요.</p>
				{:else if issue}
					<Field.Error>{issue}</Field.Error>
				{/if}
				<Dialog.Footer>
					<Button variant="outline" onclick={() => open = false}>취소</Button>
					<Button disabled={stale || !available} onclick={confirm}>넣기</Button>
				</Dialog.Footer>
			</div>
		</Dialog.Content>
	</Dialog.Root>
	{#if crop && value}<PictureCrop bind:this={cutter} {context} {...crop} />{/if}
	{#if issue && !open}<Field.Error>{issue}</Field.Error>{/if}
</Field.Field>
