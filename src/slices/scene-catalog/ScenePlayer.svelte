<!-- 비교 한 쪽의 문서와 답은 이 틀만 소유한다. 한쪽의 실패나 재시도가 다른 쪽을 다시 올리지 않는다. -->
<script lang="ts">
	import { onMount, tick, untrack } from 'svelte';
	import CoveredFrame from '$hub-ui/parts/CoveredFrame.svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import ToggleButton from '$hub-ui/parts/ToggleButton.svelte';
	import { loadMessage, type PreviewLookJson, type ScreenSceneJson, type SceneScreenJson } from './catalog.wire.ts';
	import { createPlayerDocuments } from './player-documents.svelte.ts';
	import { framePlayer, playerDocumentOf, type PlayerDocumentJson } from './player-frame.wire.ts';
	import { startPreview, type Preview, type PreviewState, type PreviewStatus } from './preview.client.ts';

	let { generation, scene, look, label, progress, playing, onPreview, direct = $bindable(), status = $bindable() }: {
		generation: NonNullable<SceneScreenJson['generation']>;
		scene: ScreenSceneJson;
		look: PreviewLookJson;
		label: string;
		progress: number;
		/** 이어서 재생하는 중. 프레임마다 바뀌는 확인 값은 적지 않는다 */
		playing: boolean;
		onPreview: () => void;
		direct: string | null;
		status: PreviewStatus;
	} = $props();

	let frame = $state<HTMLIFrameElement | null>(null);
	let control = $state<HTMLButtonElement | null>(null);
	let retryBelow = $state<HTMLButtonElement | null>(null);
	let preview = $state.raw<Preview | null>(null);
	const messageId = $props.id();
	const loading = (): PreviewState => ({ drawn: null, pending: true, failure: null, notice: null });
	const percent = (value: number) => Math.round(value * 100) + '%';
	let feedback = $state.raw(loading());
	let delayed = $state.raw<PreviewState | null>(null);
	const drawn = $derived(feedback.drawn);
	const pending = $derived(feedback.pending || (feedback.failure === null && drawn !== progress));
	// Svelte가 익명 컴포넌트에서 던진 예외에 붙이는 빈 위치 표시는 빼고 원래 여러 줄은 보존한다.
	const failure = $derived(feedback.failure?.replace(/\n\n\tin <unknown>\n?$/u, '') ?? null);
	const slow = $derived(feedback === delayed);
	const blocked = $derived(failure !== null || slow || feedback.notice !== null);
	const retryAbove = $derived(failure !== null || (slow && drawn === null));
	let retry = $state(0);
	const request = $derived({ scene, retry });
	let restore: typeof request | null = null;
	const interactive = $derived(direct === scene.id && drawn !== null && failure === null);
	const documents = createPlayerDocuments();
	let departed = $state.raw<HTMLIFrameElement | null>(null);
	let preparing = $state(false);
	let occupant: { doc: Document; id: string | null } | null = null;
	let seq = 0;
	let shownAt = 0;
	let shown: PlayerDocumentJson | null = null;
	// 플레이어 파일이 같으면 지금 문서를 쓴다. 새로 열 때는 이번 세대의 주소를 쓴다.
	const src = $derived.by(() => {
		shown = framePlayer(shownAt === retry ? shown : null, playerDocumentOf(generation));
		shownAt = retry;
		return shown?.src ?? null;
	});

	/** 사라진 단추의 초점을 복구한다. 답을 기다리는 사이 다른 곳으로 옮긴 초점은 그대로 둔다. */
	async function restoreFocus() {
		const owner = request;
		if (restore !== owner) return;
		restore = null;
		await tick();
		if (owner === request && (document.activeElement === document.body || document.activeElement === frame)) {
			control?.focus({ preventScroll: true });
		}
	}

	// 플레이어 문서 자체가 안 오거나 load에 답이 없을 때도 복구할 수 있다.
	// 새 요청마다 다른 객체를 캡처한다. 늦게라도 최신 답이 오면 지연 표시는 사라진다.
	$effect(() => {
		const sent = feedback;
		if (!sent.pending || scene.previewError !== null) return;
		const timer = setTimeout(() => {
			delayed = sent;
			void restoreFocus();
		}, 5000);
		return () => clearTimeout(timer);
	});

	$effect(() => {
		status = failure !== null || slow ? 'failed' : feedback.notice !== null ? 'noticed' : drawn === null ? 'loading' : pending ? 'waiting' : 'ready';
	});

	// 실패한 CSS 주소는 같은 문서에서 다시 읽지 않는다. 응답 없는 문서도 다른 장면에 넘기지 않는다.
	let previous = untrack(() => scene);
	let worn = untrack(() => look);
	$effect.pre(() => {
		const selected = scene;
		const wanted = look;
		untrack(() => {
			if ((selected !== previous || wanted !== worn) && (blocked || (drawn === null && selected.id !== previous.id))) retry += 1;
			previous = selected;
			worn = wanted;
		});
	});

	function redraw() {
		if (direct === scene.id) direct = null;
		retry += 1;
		restore = request;
	}

	/** 하이드레이션 전에 다 읽힌 문서와 이후의 load 를 중복 없이 센다. */
	function noteDocument() {
		if (!frame) return;
		const doc = frame.contentDocument;
		documents.note(doc);
		// 같은 창이어도 링크로 다른 문서가 실리면 그쪽에 입력을 보내지 않는다.
		departed = documents.ready(src, doc) ? null : frame;
		if (direct === scene.id) {
			direct = null;
			restore = request;
		}
	}
	onMount(() => {
		const doc = frame?.contentDocument;
		if (doc?.readyState === 'complete' && doc.URL !== 'about:blank') noteDocument();
	});

	$effect(() => {
		// 준비 전에는 앞 문서의 연결을 닫은 채 기다린다. 진행도와 직접 조작은 올리기를 다시 일으키지 않는다.
		feedback = loading();
		preview = null;
		preparing = false;
		if (!frame || scene.previewError !== null) return;
		if (frame === departed) {
			feedback = { drawn: null, pending: false, failure: '플레이어가 다른 페이지로 이동했습니다.', notice: null };
			void restoreFocus();
			return;
		}
		const doc = frame.contentDocument;
		if (!documents.ready(src, doc) || !doc) return;
		// 새 문서나 같은 장면의 저장은 그리는 대로 보인다. 다른 장면의 잔상은 확인 전까지 가린다.
		const same = occupant?.doc !== doc || occupant.id === scene.id;
		occupant = { doc, id: same ? scene.id : null };
		preparing = same;
		// 지금 값을 한 번만 읽는다. 이후의 끌기는 이 연결에서 seek로만 보낸다.
		const load = loadMessage(++seq, request.scene, generation.themes, untrack(() => progress), look);
		const connection = startPreview(frame, load, (answer) => {
			if (document.activeElement === retryBelow || (retryAbove && document.activeElement === control)) restore = request;
			feedback = answer;
			if (answer.drawn !== null) occupant = { doc, id: scene.id };
			if (answer.failure !== null && direct === scene.id) {
				direct = null;
				restore = request;
			}
			if (!answer.pending) {
				onPreview();
				void restoreFocus();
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
		{#if retryAbove}
			<Button bind:ref={control} variant="outline" aria-describedby={messageId} onclick={redraw}>다시 그리기</Button>
		{:else if scene.previewError === null}
			<ToggleButton
				bind:ref={control}
				pressed={interactive}
				class="max-md:h-9 max-md:px-1 max-md:text-3xs"
				disabled={drawn === null}
				aria-label={label + (interactive ? ' 조작 종료' : ' 직접 조작')}
				onclick={() => interactive ? stop() : (direct = scene.id)}
			>{interactive ? '조작 종료' : '직접 조작'}</ToggleButton>
		{/if}
	</div>
	{#if scene.previewError !== null}
		<p class="rounded-md border bg-background p-pane wrap-anywhere text-destructive" role="status">
			{scene.id} 미리보기 오류 · {scene.previewError}
		</p>
	{:else}
		{#if retryAbove}
			<p id={messageId} role="status" class="mb-2 wrap-anywhere text-destructive" data-testid="scene-failure">
				{#if failure !== null}
					장면을 그리지 못했습니다. {scene.id}: {failure}
					{#if drawn !== null}마지막 확인 {percent(drawn)}{/if}
					{#if feedback.notice}{feedback.notice}{/if}
				{:else}
					플레이어가 응답하지 않습니다.
				{/if}
			</p>
		{/if}
		{#key retry}
			<CoveredFrame
				bind:frame {src} {interactive}
				title={label + ' ' + scene.id}
				label={label + ' 무대'}
				class={['w-full bg-background', look.canvas.height === 800 ? 'aspect-16/10' : 'aspect-video', interactive ? 'ring-2 ring-ring' : 'ring-1 ring-stage-line',
					drawn === null && (!preparing || failure !== null) && 'invisible'].filter(Boolean).join(' ')}
				frameData={{
					'data-testid': 'scene-player',
					'data-scene-id': scene.id,
					'data-mounted': drawn !== null ? scene.id : undefined,
					'data-progress': drawn !== null ? String(drawn) : undefined
				}}
				onload={noteDocument}
			/>
		{/key}
		{#if drawn === null && !retryAbove}
			<p role="status" class="mt-2 text-2xs text-muted-foreground">장면 준비 중</p>
		{:else if drawn !== null && failure === null && ((pending && (!playing || slow)) || feedback.notice)}
			<div class="mt-2 flex flex-wrap items-center justify-between gap-field text-2xs">
				<div id={messageId} role="status" class="min-w-0 wrap-anywhere" class:text-muted-foreground={!blocked}>
					{#if pending && (!playing || slow)}
						<p>{percent(progress)} {slow ? '반영 지연' : '반영 중'} · 마지막 확인 {percent(drawn)}</p>
					{/if}
					{#if feedback.notice}<p>{feedback.notice}</p>{/if}
				</div>
				{#if blocked}
					<Button bind:ref={retryBelow} variant="outline" aria-describedby={messageId} onclick={redraw}>다시 그리기</Button>
				{/if}
			</div>
		{/if}
	{/if}
</section>
