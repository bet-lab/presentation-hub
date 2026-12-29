<!-- 글과 함께 움직이는 번호. 이미지를 그린 실제 면 또는 준비를 끝낸 무대만 선택기에 연결한다. -->
<script lang="ts">
	import { tick, type Snippet } from 'svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { markName } from './object.values.ts';
	import ObjectData from './ObjectData.svelte';
	import PicturePicker from './PicturePicker.svelte';
	import { insertPlace, markSummary, matchingPicture, reviseText, type PictureText, type RequestPicture } from './reference-request.client.ts';
	import type { MarkJson } from './request.wire.ts';

	let { picture, showLabel = true, draft, change, input, saving, viewing, children, composing = false, waiting = false, onpending }: {
		picture?: RequestPicture; draft: PictureText; change: (value: PictureText) => void;
		input: HTMLTextAreaElement | null; showLabel?: boolean; saving: boolean; viewing?: number; children: Snippet;
		composing?: boolean; waiting?: boolean; onpending?: (pending: boolean) => void;
	} = $props();

	const stale = $derived(!!draft.focus && !matchingPicture(draft.focus, picture?.basis));
	const marks = $derived(draft.focus?.marks ?? []);
	let error = $state('');
	let shown = $state('');
	let failed = $state('');
	let retry = $state<number>();
	/** 저장한 상세나 열었던 번호가 바뀌면 그 번호부터 다시 보인다. */
	let selected = $derived(viewing && draft.focus ? viewing : undefined);
	let expanded = $state<number>();
	const uid = $props.id();
	const replace = $derived(marks.find((mark) => mark.n === retry));
	const active = $derived(stale ? undefined : selected);
	const src = $derived(picture && 'src' in picture ? picture.src : '');
	const basis = $derived(picture?.basis);
	const touch = '[@media(hover:none)]:min-h-11 [@media(hover:none)]:min-w-11';
	let board = $state<HTMLElement>();
	let choices = $state.raw<Snippet | null>(null);

	/** 보이는 번호만 다시 고르거나 커서에 새 번호를 넣는다. 터치에서는 키보드가 그림을 가리지 않게 한다. */
	async function pick(place: Omit<MarkJson, 'n'>) {
		if (!picture || saving || viewing || stale || !input) return;
		error = '';
		selected = undefined;
		expanded = undefined;
		if (replace && draft.focus) {
			const n = replace.n;
			change({ text: draft.text, focus: { ...draft.focus, marks: marks.map((mark) => mark.n === n ? { ...place, n } : mark) } });
			retry = undefined;
			return;
		}
		retry = undefined;
		// 조합 중인 글자를 기존 입력으로 확정한 뒤 그 뒤에 번호를 넣는다.
		if (composing) input.blur();
		const next = insertPlace(reviseText(draft.focus, input.value), picture.basis, place, input.selectionStart, input.selectionEnd);
		if (!next) {
			error = '한 요청에는 20곳까지 표시할 수 있습니다. 번호를 지운 뒤 다시 고르세요.';
			return;
		}
		// 브라우저의 입력 이력에 번호를 별도 동작으로 남긴다. 터치 화면에서 접은 자판은 열지 않는다.
		if (matchMedia('(hover: hover)').matches) input.focus({ preventScroll: true });
		if (document.activeElement === input && typeof document.execCommand === 'function') {
			document.execCommand('insertText', false, next.text.charAt(next.caret - 1));
		}
		change({ text: next.text, focus: next.focus });
		await tick();
		if (!input?.isConnected) return;
		input.setSelectionRange(next.caret, next.caret);
	}

	/** 여러 번 쓴 번호도 모두 지워서 새 표시가 옛 글에 붙지 않게 한다. */
	function remove(n: number) {
		change(reviseText(draft.focus, draft.text.replaceAll(markName(n), '')));
		selected = retry = undefined;
		if (expanded === n) expanded = undefined;
		error = '';
	}

	/** 고른 번호만 보이면 겹친 표시도 찾을 수 있다. 다시 누르면 모두 보인다. */
	function locate(n: number) {
		selected = active === n ? undefined : n;
		board?.scrollIntoView({ block: 'nearest' });
	}
</script>

{#snippet overlay(frame: HTMLIFrameElement | null)}
	{#if picture && basis && !stale}
		<PicturePicker {frame} canvas={basis.canvas} scene={basis.scene} progress={basis.progress} stop={'stop' in picture ? picture.stop : undefined}
			marks={active && marks.some((m) => m.n === active) ? marks.filter((m) => m.n === active) : marks}
			onpick={pick} {onpending} onchoices={(panel) => choices = panel} disabled={saving || !!viewing} onerror={(message) => error = message} />
	{/if}
{/snippet}

<div class="grid min-w-0 gap-2 md:grid-cols-[minmax(0,1fr)_minmax(16rem,32%)] md:gap-4" data-request-picture>
	<div class="min-w-0 space-y-2" bind:this={board}>
		{#if stale || !picture}
			<p role="alert" class="text-sm wrap-anywhere">표시했던 그림과 현재 그림이 다릅니다. {viewing ? '저장한 번호와 자료만 표시합니다.' : '원래 그림으로 돌아가거나 번호를 지우고 다시 고르세요.'}</p>
		{:else}
			{#if showLabel || !viewing}
				<div class="flex flex-wrap justify-between gap-1 text-xs text-muted-foreground">
					{#if showLabel}<strong class="wrap-anywhere text-foreground">{picture.label}</strong>{/if}
					{#if !viewing}<span>{replace ? markName(replace.n) + '의 새 위치를 고르세요.' : 'src' in picture ? '누르거나 끌어서 영역을 표시하세요.' : '대상을 누르거나 영역을 끌어 표시하세요.'}</span>{/if}
				</div>
			{/if}
			{#key JSON.stringify(picture.basis)}
				{#if 'src' in picture}
					<div class="grid min-w-0 grid-cols-1 place-items-center bg-canvas">
						{#if failed === src}
							<p class="p-4" role="alert">그림을 불러오지 못했습니다. <Button variant="outline" onclick={() => failed = ''}>다시 시도</Button></p>
						{:else}
							<div class="relative w-fit min-w-0 max-w-full">
								<img {src} alt={picture.label} draggable="false" class="block h-auto max-h-[56dvh] w-auto max-w-full select-none"
									onload={() => shown = src} onerror={() => failed = src} />
								{#if shown === src}{@render overlay(null)}{/if}
							</div>
						{/if}
					</div>
				{:else}
					{@render picture.render(overlay)}
				{/if}
			{/key}
			{@render choices?.()}
		{/if}
		{#if error}<p role="alert" class="text-destructive">{error}</p>{/if}
	</div>
	<div class="min-w-0 space-y-3">
		{#if marks.length}
			<ul class="max-h-[max(8rem,28dvh)] divide-y overflow-y-auto" aria-label="가리킨 대상" aria-live="polite">
				{#each marks as mark (mark.n)}
					<li data-focus-row={mark.n} class="flex flex-wrap items-center justify-end gap-1 py-1 text-xs wrap-anywhere">
						<Button variant="ghost" class={['h-auto justify-start px-1 text-left whitespace-normal wrap-anywhere', mark.object ? 'w-full' : 'mr-auto', touch]}
							aria-pressed={active === mark.n} disabled={stale} onclick={() => locate(mark.n)}>{markSummary(mark)}</Button>
						{#if mark.object && (mark.object.from || mark.object.code || Object.keys(mark.object.data ?? {}).length)}
							<Button variant="ghost" class={['mr-auto px-1 text-muted-foreground', touch]}
								aria-expanded={expanded === mark.n} aria-controls={uid + '-' + mark.n}
								aria-label={markName(mark.n) + (expanded === mark.n ? ' 자료 접기' : ' 자료 보기')}
								onclick={() => expanded = expanded === mark.n ? undefined : mark.n}>
								{expanded === mark.n ? '자료 접기' : '자료 보기'}
							</Button>
						{/if}
						{#if !viewing}
							{#if !stale}<Button variant="outline" class={touch} disabled={saving || waiting} aria-pressed={replace?.n === mark.n}
								aria-label={markName(mark.n) + ' 다시 고르기'}
								onclick={() => { retry = retry === mark.n ? undefined : mark.n; selected = retry; board?.scrollIntoView({ block: 'nearest' }); }}>
								{replace?.n === mark.n ? '다시 고르기 취소' : '다시 고르기'}
							</Button>{/if}
							<Button variant="ghost" class={touch} disabled={saving || waiting} aria-label={markName(mark.n) + ' 빼기'} onclick={() => remove(mark.n)}>빼기</Button>
						{/if}
						{#if mark.object}
							<div id={uid + '-' + mark.n} class="w-full py-1" hidden={expanded !== mark.n}><ObjectData object={mark.object} /></div>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}
		{@render children()}
	</div>
</div>
