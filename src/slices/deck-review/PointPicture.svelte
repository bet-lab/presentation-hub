<!-- 지목하는 한 장만 실제 플레이어로 연다. 문서와 멈춤점이 확인되기 전에는 그림도 입력도 열지 않는다. -->
<script lang="ts">
	import { tick } from 'svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { revealEntry } from './note-position.client.ts';
	import type { Mark } from './notes.client.ts';
	import type { PictureStamp, ReviewPicture } from './review-picture.client.ts';
	import type { ReviewView } from './review-view.svelte.ts';

	let { view, source, input }: { view: ReviewView; source: ReviewPicture; input: HTMLTextAreaElement | null } = $props();
	const Picker = $derived(view.pointing.Picker);
	const player = $derived(view.pointing.preview.player(source));
	const ratio = $derived(source.canvas.w / source.canvas.h);
	let frame = $state<HTMLIFrameElement>();
	let ready = $state.raw<PictureStamp | null>(null);
	let error = $state('');
	let hint = $state('');
	let retry = $state(0);

	$effect(() => {
		ready = null;
		error = '';
		hint = '';
		if (!frame || !player) return;
		return view.pointing.preview.draw(frame, source, (result, failure) => {
			ready = result;
			error = failure;
		});
	});

	/** 입력하던 자리에 번호를 넣는다. 터치에서는 글을 누를 때까지 키보드를 열지 않는다. */
	async function pick(place: Omit<Mark, 'n'>) {
		if (!ready || !input || view.reading) return;
		const caret = view.pick(source, place, input.selectionStart, input.selectionEnd);
		if (caret === undefined) {
			hint = view.pointing.nextMarkNumber(view.draft) === null ? '한 메모에는 20곳까지 표시할 수 있습니다.' : '그림을 다시 열고 골라 주세요.';
			return;
		}
		hint = '';
		await tick();
		if (source !== view.picture || !input) return;
		input.setSelectionRange(caret, caret);
		if (!view.waiting) revealEntry(input, 'mark');
		if (matchMedia('(hover: hover)').matches) input.focus({ preventScroll: true });
	}
</script>

<div class="relative mx-auto w-full overflow-hidden bg-canvas ring-1 ring-stage-line" style:aspect-ratio={ratio}
	style:max-width={ratio * 55 + 'svh'} data-point-picture={source.which} aria-busy={!!player && !ready && !error}>
	{#if player}
		{#key retry}
			<iframe bind:this={frame} src={player} tabindex="-1" title={source.which === 'next' ? '실험에서 고칠 그림' : '라이브 참고 그림'}
				class={['pointer-events-none absolute inset-0 size-full border-0', !ready && 'invisible']} data-drawn-stop={ready ? source.at : undefined}></iframe>
		{/key}
	{/if}
	{#if !player || error}
		<div role="alert" class="absolute inset-0 grid place-content-center justify-items-center gap-2 p-3 text-center text-xs break-keep">
			<p>{error || '그림의 판이 달라졌습니다. 비교를 다시 읽고 대상을 고르세요.'}</p>
			{#if player}<Button variant="outline" class="[@media(hover:none)]:h-11" onclick={() => retry++}>다시 시도</Button>{/if}
			<Button variant="outline" class="[@media(hover:none)]:h-11" onclick={view.reload}>비교 다시 읽기</Button>
		</div>
	{:else if ready && frame}
		<Picker {frame} picture={ready} canvas={source.canvas} marks={view.shownMarks} disabled={!!view.reading}
			onpending={(pending) => view.waitFor(source, pending)}
			onpick={(place) => { void pick(place); }} onerror={(message) => { hint = message; }} />
	{:else}
		<p role="status" class="absolute inset-0 grid place-content-center p-3 text-xs text-muted-foreground">그림을 준비하고 있습니다.</p>
	{/if}
</div>
{#if hint}<p role="alert" class="text-xs text-warning break-keep">{hint}</p>{/if}
