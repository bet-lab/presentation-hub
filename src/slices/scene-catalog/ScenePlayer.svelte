<!-- 비교 한 쪽의 문서와 답은 이 틀만 소유한다. 한쪽의 실패나 재시도가 다른 쪽을 다시 올리지 않는다. -->
<script lang="ts">
	import { onMount, tick } from 'svelte';
	import CoveredFrame from '$hub-ui/parts/CoveredFrame.svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { loadMessage, type ScreenSceneJson, type SceneScreenJson } from './catalog.wire.ts';
	import { createPlayerDocuments } from './player-documents.svelte.ts';
	import { framePlayer, playerDocumentOf, type PlayerDocumentJson } from './player-frame.wire.ts';
	import { startPreview, type Preview } from './preview.client.ts';

	let { generation, scene, label, progress, direct = $bindable() }: {
		generation: NonNullable<SceneScreenJson['generation']>;
		scene: ScreenSceneJson;
		label: string;
		progress: number;
		direct: string | null;
	} = $props();

	let frame = $state<HTMLIFrameElement | null>(null);
	let control = $state<HTMLButtonElement | null>(null);
	let preview = $state.raw<Preview | null>(null);
	let drawn = $state<number | null>(null);
	let failure = $state<string | null>(null);
	let retry = $state(0);
	const request = $derived({ scene, retry });
	let restore: typeof request | null = null;
	const interactive = $derived(direct === scene.id && drawn !== null && failure === null);
	const documents = createPlayerDocuments();
	let seq = 0;
	let shown: PlayerDocumentJson | null = null;
	// 플레이어 파일이 같으면 새 세대의 청크도 지금 문서에서 읽는다.
	const src = $derived.by(() => {
		shown = framePlayer(shown, playerDocumentOf(generation));
		return shown?.src ?? null;
	});

	/** 하이드레이션 전에 다 읽힌 문서와 이후의 load 를 중복 없이 센다. */
	function noteDocument() {
		documents.note(frame?.contentDocument);
		if (direct === scene.id) {
			direct = null;
			restore = request;
		}
	}
	onMount(noteDocument);

	$effect(() => {
		// 준비 전에는 앞 문서의 연결을 닫은 채 기다린다. 진행도와 직접 조작은 올리기를 다시 일으키지 않는다.
		drawn = null;
		failure = null;
		preview = null;
		if (!frame || !documents.ready(src, frame.contentDocument) || scene.previewError !== null) return;
		// 같은 장면의 명시적 재시도도 새 번호로 보낸다.
		const load = loadMessage(++seq, request.scene, generation.themes);
		const connection = startPreview(frame, load, (value, error) => {
			drawn = value;
			// Svelte가 익명 컴포넌트에서 던진 예외에 붙이는 빈 위치 표시는 빼고 원래 여러 줄은 보존한다.
			failure = error?.replace(/\n\n\tin <unknown>\n?$/u, '') ?? null;
			if (error !== null && direct === scene.id) {
				direct = null;
				restore = request;
			}
			if (restore === request) {
				restore = null;
				void tick().then(() => control?.focus({ preventScroll: true }));
			}
		});
		preview = connection;
		return connection.close;
	});

	$effect(() => preview?.seek(progress));

	/** 조작을 끝내면 허브의 같은 단추로 돌아온다. */
	function stop() {
		direct = null;
		control?.focus({ preventScroll: true });
	}

	/** 대화창이 떠 있으면 그 층에서 먼저 Esc 를 받는다. */
	function escape(event: KeyboardEvent) {
		if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented || document.querySelector('[role="dialog"]')) return;
		event.preventDefault();
		event.stopPropagation();
		stop();
	}

	$effect(() => {
		if (!frame) return;
		// 덮개뿐 아니라 문서 안의 autofocus 도 막는다.
		frame.inert = !interactive;
		if (!interactive || !documents.ready(src, frame.contentDocument)) return;
		const doc = frame.contentDocument;
		doc?.addEventListener('keydown', escape, true);
		window.addEventListener('keydown', escape);
		frame.contentWindow?.focus();
		return () => {
			doc?.removeEventListener('keydown', escape, true);
			window.removeEventListener('keydown', escape);
		};
	});
</script>

<section class="min-w-0" aria-label={label + ' ' + scene.id} data-preview={label}>
	<div class="flex min-h-11 items-center justify-between gap-field pb-1.5 md:min-h-9">
		<div class="flex min-w-0 flex-col md:flex-row md:items-baseline md:gap-1.5">
			<strong class="shrink-0 font-semibold">{label}</strong>
			<code class="truncate font-mono text-3xs text-muted-foreground" title={scene.id}>{scene.id}</code>
		</div>
		{#if failure !== null}
			<Button bind:ref={control} variant="outline" onclick={() => { retry += 1; restore = request; }}>다시 그리기</Button>
		{:else if scene.previewError === null}
			<Button
				bind:ref={control}
				variant={interactive ? 'default' : 'outline'}
				class="max-md:h-9 max-md:px-1 max-md:text-3xs"
				disabled={drawn === null}
				aria-pressed={interactive}
				aria-label={label + (interactive ? ' 조작 종료' : ' 직접 조작')}
				onclick={() => interactive ? stop() : (direct = scene.id)}
			>{interactive ? '조작 종료' : '직접 조작'}</Button>
		{/if}
	</div>
	{#if scene.previewError !== null}
		<p class="rounded-md border bg-background p-pane wrap-anywhere text-destructive" role="status">
			{scene.id} 미리보기 오류 · {scene.previewError}
		</p>
	{:else}
		{#if failure !== null}
			<p role="status" class="mb-2 wrap-anywhere text-destructive" data-testid="scene-failure">장면을 그리지 못했습니다. {scene.id}: {failure}</p>
		{/if}
		<CoveredFrame
			bind:frame {src} {interactive}
			title={label + ' ' + scene.id}
			label={label + ' 무대'}
			class={['aspect-video w-full bg-background', interactive ? 'ring-2 ring-ring' : 'ring-1 ring-stage-line',
				drawn === null && 'invisible'].filter(Boolean).join(' ')}
			frameData={{
				'data-testid': 'scene-player',
				'data-scene-id': scene.id,
				'data-mounted': drawn !== null ? scene.id : undefined,
				'data-progress': drawn !== null ? String(drawn) : undefined
			}}
			onload={noteDocument}
		/>
	{/if}
</section>
