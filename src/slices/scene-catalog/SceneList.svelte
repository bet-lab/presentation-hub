<!--
	장면 화면. 허브 틀의 본문 자리에 왼쪽 장면 목록과 오른쪽 무대를 둔다. 무대를 담는 칸의 바탕은 캔버스(--canvas)이고, 무대는 16:9 로
	그 칸에 맞게 커지되 넘치지 않는다. 좁은 화면에서는 목록 아래에 무대를 쌓는다. 무대는 덮개를 얹은 iframe 이라, 무대를 눌러도 초점이
	플레이어 문서로 들어가지 않는다. 이 화면은 플레이어에 키를 넘기지 않는다.
	고른 장면은 주소의 보기 상태(?scene=)에 있고, 화면은 따로 들고 있지 않는다. 고르면 얕게 바꿔 load 를 다시 돌리지 않는다.
	주소의 장면이 없거나 목록에 없으면 첫 장면을 고른 것으로 본다.
	빌드 알림 구독이 다시 붙지 않고 끝나면(감시가 멈춘 작업 공간은 204 로 답한다) 화면이 더 따라오지 않는다는 알림과 다시 읽기를 띄운다. 구독을 새로
	만들거나 화면이 사라지면 그 알림을 걷는다.
-->
<script lang="ts">
	import { onDestroy, onMount, tick } from 'svelte';
	import CircleAlertIcon from '@lucide/svelte/icons/circle-alert';
	import { beforeNavigate, invalidateAll } from '$app/navigation';
	import { navigating } from '$app/state';
	import CoveredFrame from '$hub-ui/parts/CoveredFrame.svelte';
	import { clearFailure, showFailure } from '$hub-ui/parts/failure-toast.ts';
	import BuildErrors from './BuildErrors.svelte';
	import ScenePicture from './ScenePicture.svelte';
	import { createPictureQueue } from './scene-pictures.client.ts';
	import { EVENTS_ENDED, watchEventsEnd } from './events-end.client.ts';
	import {
		buildErrors,
		chosenScene,
		loadMessage,
		readBuildEvent,
		readPlayerReply,
		renderedGeneration,
		SCENE_VIEW,
		type SceneScreenJson,
		type SceneView,
		type ScreenBuildJson
	} from './catalog.wire.ts';
	import { createGenerationSync } from './generation-sync.client.ts';
	import { createPlayerDocuments } from './player-documents.svelte.ts';
	import { framePlayer, playerDocumentOf, type PlayerDocumentJson } from './player-frame.wire.ts';

	// load 에는 그 세대의 기본 테마를 실어, 플레이어가 장면을 기본 테마로 그린다.
	// 서버의 build 알림(SSE)을 받아 새 세대면 목록을 다시 읽고 load 를 다시 보낸다(테마 주소도 새 세대의 것이다).
	// 실패면 거절을 보이고 화면은 그대로 둔다. 플레이어 파일이 바뀐 세대면 플레이어 문서를 다시 띄우고, 새 문서가 다 읽힌 뒤에만
	// load 를 보낸다(그동안 iframe 에 남은 앞 문서에는 보내지 않는다).

	let {
		stage,
		generation,
		view,
		eventsUrl
	}: {
		stage: SceneScreenJson;
		/** 틀이 아는 세대(레이아웃이 실은 세대 id). 틀의 테마 오류와 명령 팔레트의 장면이 이 세대의 것이다 */
		generation: string | null;
		/** 주소의 보기 상태. 고른 장면을 SCENE_VIEW 이름으로 읽고 바꾼다 */
		view: SceneView;
		/** 빌드 알림(SSE)의 주소. 바뀌면 앞 구독을 닫고 새로 연다 */
		eventsUrl: string;
	} = $props();

	const AUTHORING_GUIDE = 'https://github.com/bet-lab/presentation-hub/blob/main/skills/authoring-scenes/SKILL.md';
	const PREVIEW_FALLBACK_MS = 15_000;
	const listId = $props.id();

	let live = $state<ScreenBuildJson | null>(null);
	let frame = $state<HTMLIFrameElement | null>(null);
	// 다 읽힌 플레이어 문서. 띄우려는 문서가 다 읽히면 지금 장면을 보내고, 새 문서가 다 읽힐 때마다 다시 보낸다
	const documents = createPlayerDocuments();
	let interactive = $state(false);
	// 목록 그림이 연결을 모두 차지하면 첫 무대의 테마와 글꼴이 밀린다. 첫 응답 뒤에는 장면을 바꿔도 그림을 유지한다.
	let picturesEnabled = $state(false);
	const watchPicture = createPictureQueue();
	let mounted = $state<string | null>(null);
	let failure = $state<string | null>(null);

	// 띄운 플레이어 문서는 플레이어 파일이 바뀐 세대가 올 때만 바꾼다. 그 밖의 새 세대의 장면은 띄운 문서가 /g/<새 id>/ 에서 불러온다
	let shown: PlayerDocumentJson | null = null;
	const playerSrc = $derived.by(() => {
		shown = framePlayer(shown, playerDocumentOf(stage.generation));
		return shown?.src ?? null;
	});
	// 작업 공간의 알림과 그림은 같은 접두사를 쓴다. 첫 인사 뒤 같은 세대가 다시 와도 그림을 새로 받는다.
	let revision = $state(0);
	const base = $derived(eventsUrl.slice(0, eventsUrl.lastIndexOf('/')));
	const thumbnailUrl = (id: string): string =>
		`${base}/scenes/${encodeURIComponent(id)}/thumbnail?generation=${encodeURIComponent(stage.generation?.id ?? '')}&revision=${revision}`;

	const scenes = $derived(stage.generation?.scenes ?? []);
	const current = $derived(chosenScene(scenes, view.get(SCENE_VIEW)));
	const errors = $derived(buildErrors(live ?? stage.lastBuild));

	let seq = 0;
	let sent = 0;

	const notePlayerDocument = (): void => {
		documents.note(frame?.contentDocument);
	};

	const choose = (id: string): void => {
		void view.set(SCENE_VIEW, id, { shallow: true });
	};

	$effect(() => {
		const target = frame?.contentWindow;
		if (!documents.ready(playerSrc) || target === null || target === undefined || current === null) return;
		seq += 1;
		sent = seq;
		failure = null;
		target.postMessage(loadMessage(seq, current, stage.generation?.themes ?? {}), location.origin);
	});

	// 이 화면이 떠 있는 동안 시작을 들은 이동의 수. 장면을 고르는 얕은 이동도, 갔다가 되돌아오거나 고른 장면을 다시 고르는 이동도 센다.
	// 이동이 시작되면 돌고 있던 다시 읽기의 결과가 버려진다. 앞 이동이 끝나기 전에 겹쳐 시작된 이동(느린 페이지 이동 중에 누른 링크나
	// 고른 장면)은 SvelteKit 이 시작을 알리지 않는다. 그런 이동은 진행 중인 이동을 가리키는 값(navigating.complete. 이동마다 새
	// 약속이고 끝나면 null)이 바뀐 것으로 안다
	let moves = 0;
	beforeNavigate(() => {
		moves += 1;
	});

	// 다시 읽는 동안 세대가 또 바뀌면, 다 읽은 뒤 마지막으로 알린 세대에 맞춰 다시 읽는다. 화면이 사라지면 더 읽지 않는다.
	// 장면 목록의 세대와 틀이 아는 세대가 다르면 어느 세대도 그리는 것이 아니다. 알림이 오면 다시 읽어 둘을 맞춘다(다른 화면에서
	// 알림을 놓친 채 이 화면으로 오면 목록만 새 세대다)
	const sync = createGenerationSync({
		rendered: () => renderedGeneration(stage.generation?.id ?? null, generation),
		moves: () => moves,
		pending: () => navigating.complete,
		refresh: async () => {
			await invalidateAll();
			await tick();
		}
	});
	onDestroy(() => sync.stop());

	$effect(() => {
		const events = new EventSource(eventsUrl);
		let greeted = false;
		events.addEventListener('build', (event: MessageEvent<string>) => {
			const build = readBuildEvent(event.data);
			if (build === null) return;
			live = build;
			if (build.ok) {
				if (greeted && build.generation === stage.generation?.id) revision += 1;
				greeted = true;
				sync.built(build.generation);
			}
		});
		watchEventsEnd(events, {
			show: (notice) => showFailure(notice.message, notice.run, notice.action),
			reload: () => location.reload()
		});
		return () => {
			events.close();
			clearFailure(EVENTS_ENDED);
		};
	});

	onMount(() => {
		// 서버가 그린 단추를 너무 일찍 눌러 선택을 잃지 않게 한다.
		interactive = true;
		// 플레이어 문서 자체를 받지 못하면 실패 응답도 오지 않는다. 그때도 목록으로 다른 장면을 찾을 수 있게 한다.
		const fallback = window.setTimeout(() => {
			picturesEnabled = true;
		}, PREVIEW_FALLBACK_MS);
		// 하이드레이션 전에 플레이어 문서가 이미 다 읽혔으면 load 이벤트를 놓쳤다
		notePlayerDocument();

		const onMessage = (event: MessageEvent): void => {
			if (event.source !== frame?.contentWindow || event.origin !== location.origin) return;
			const reply = readPlayerReply(event.data);
			if (reply === null || reply.seq !== sent) return;
			window.clearTimeout(fallback);
			picturesEnabled = true;
			if (reply.type === 'mounted') {
				mounted = reply.scene;
				failure = null;
			} else {
				mounted = null;
				failure = `${reply.scene}: ${reply.message}`;
			}
		};
		addEventListener('message', onMessage);
		return () => {
			window.clearTimeout(fallback);
			removeEventListener('message', onMessage);
		};
	});
</script>

<!-- 본문 자리의 남은 높이를 채운다. 좁은 화면에서는 무대 칸이 아래까지 캔버스 바탕으로 이어진다 -->
<div class="flex min-h-body flex-col md:h-body md:min-h-0 md:flex-row">
	<section
		aria-label="장면 목록"
		class="flex max-h-60 shrink-0 flex-col overflow-y-auto border-b md:max-h-none md:w-56 md:border-r md:border-b-0"
		data-testid="scene-list"
		data-generation={stage.generation?.id ?? ''}
	>
		{#if scenes.length > 0}
			<ul class="grid grid-cols-2 content-start py-1 md:grid-cols-1">
				{#each scenes as scene (scene.id)}
					{@const src = thumbnailUrl(scene.id)}
					{@const descriptionId = `${listId}-picture-${scene.id}`}
					<li>
						<!-- 고른 줄은 회색 칠과 굵기로만 보인다. 파랑은 초점 고리에만 쓴다 -->
						<button
							type="button"
							data-testid="scene-item"
							disabled={!interactive}
							data-scene-id={scene.id}
							aria-pressed={scene.id === current?.id}
							class="flex min-h-13 w-full min-w-0 items-center gap-2 px-pane text-left font-mono outline-none md:min-h-15 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-pressed:bg-accent aria-pressed:font-semibold aria-pressed:text-accent-foreground"
							aria-label={scene.id}
							aria-describedby={descriptionId}
							onclick={() => choose(scene.id)}
						>
							{#key src}
								<ScenePicture src={picturesEnabled ? src : undefined} {descriptionId} {watchPicture} />
							{/key}
							<span class="truncate" title={scene.id}>{scene.id}</span>
						</button>
					</li>
				{/each}
			</ul>
		{:else}
			<div class="flex flex-col items-start gap-1 p-pane">
				<p class="text-sm text-balance">장면이 없습니다.</p>
				<a
					href={AUTHORING_GUIDE}
					target="_blank"
					rel="noopener noreferrer"
					class="rounded-sm font-medium underline decoration-muted-foreground underline-offset-4 outline-none hover:decoration-foreground hover:decoration-2 focus-visible:ring-2 focus-visible:ring-ring">장면 작성 문서</a
				>
			</div>
		{/if}
	</section>

	<section aria-label="무대" class="flex min-h-0 min-w-0 flex-1 flex-col bg-canvas">
		<!-- 알림 자리. 빌드 거절과 그리기 실패를 무대 위에 쌓는다. 무대는 남은 자리에 맞춰 선다 -->
		{#if errors.length > 0 || failure !== null}
			<div class="flex shrink-0 flex-col gap-pane px-page pt-page">
				{#if errors.length > 0}
					<BuildErrors {errors} />
				{/if}
				{#if failure !== null}
					<p
						class="flex items-start gap-1.5 rounded-lg border border-destructive/50 bg-background p-pane text-destructive"
						data-testid="scene-failure"
						role="status"
					>
						<CircleAlertIcon class="mt-0.75 size-3.5 shrink-0" aria-hidden="true" />
						<span>장면을 그리지 못했습니다. {failure}</span>
					</p>
				{/if}
			</div>
		{/if}

		<!-- 넓은 화면에서는 이 칸의 크기에 맞춰 무대의 폭을 정한다(칸에 16:9 로 들어가는 가장 큰 폭) -->
		<div class="flex min-h-0 flex-1 items-start justify-center p-page md:items-center md:[container-type:size]">
			<!-- 무대는 덮개를 얹은 iframe 이다. 무대를 눌러도 초점이 플레이어 문서로 들어가지 않아 틀의 단축키가 계속 듣는다 -->
			<CoveredFrame
				bind:frame
				src={playerSrc}
				title="장면"
				label="장면 무대"
				class="aspect-video w-full bg-canvas ring-1 ring-stage-line md:w-[min(100cqw,_100cqh_*_16_/_9)]"
				frameData={{ 'data-testid': 'scene-player', 'data-mounted': mounted ?? undefined }}
				onload={notePlayerDocument}
			/>
		</div>
	</section>
</div>
