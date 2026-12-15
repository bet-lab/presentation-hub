<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import {
		buildErrors,
		loadMessage,
		readBuildEvent,
		readPlayerReply,
		type SceneScreenJson,
		type ScreenBuildJson
	} from './catalog.wire.ts';
	import { createGenerationSync } from './generation-sync.client.ts';
	import { createPlayerDocuments } from './player-documents.svelte.ts';
	import { framePlayer, playerDocumentOf, type PlayerDocumentJson } from './player-frame.wire.ts';

	// 장면 목록과 플레이어. load 에는 그 세대의 기본 테마를 실어, 플레이어가 장면을 기본 테마로 그린다.
	// 서버의 build 알림(SSE)을 받아 새 세대면 목록을 다시 읽고 load 를 다시 보낸다(테마 주소도 새 세대의 것이다).
	// 실패면 거절을 보이고 화면은 그대로 둔다. 플레이어 파일이 바뀐 세대면 플레이어 문서를 다시 띄우고, 새 문서가 다 읽힌 뒤에만
	// load 를 보낸다(그동안 iframe 에 남은 앞 문서에는 보내지 않는다).

	let { stage }: { stage: SceneScreenJson } = $props();

	let selected = $state<string | null>(null);
	let live = $state<ScreenBuildJson | null>(null);
	let frame = $state<HTMLIFrameElement | null>(null);
	// 다 읽힌 플레이어 문서. 띄우려는 문서가 다 읽히면 지금 장면을 보내고, 새 문서가 다 읽힐 때마다 다시 보낸다
	const documents = createPlayerDocuments();
	let mounted = $state<string | null>(null);
	let failure = $state<string | null>(null);

	// 띄운 플레이어 문서는 플레이어 파일이 바뀐 세대가 올 때만 바꾼다. 그 밖의 새 세대의 장면은 띄운 문서가 /g/<새 id>/ 에서 불러온다
	let shown: PlayerDocumentJson | null = null;
	const playerSrc = $derived.by(() => {
		shown = framePlayer(shown, playerDocumentOf(stage.generation));
		return shown?.src ?? null;
	});
	const scenes = $derived(stage.generation?.scenes ?? []);
	const current = $derived(scenes.find((s) => s.id === selected) ?? scenes[0] ?? null);
	const errors = $derived(buildErrors(live ?? stage.lastBuild));

	let seq = 0;
	let sent = 0;

	const notePlayerDocument = (): void => {
		documents.note(frame?.contentDocument);
	};

	$effect(() => {
		const target = frame?.contentWindow;
		if (!documents.ready(playerSrc) || target === null || target === undefined || current === null) return;
		seq += 1;
		sent = seq;
		failure = null;
		target.postMessage(loadMessage(seq, current, stage.generation?.themes ?? {}), location.origin);
	});

	onMount(() => {
		// 하이드레이션 전에 플레이어 문서가 이미 다 읽혔으면 load 이벤트를 놓쳤다
		notePlayerDocument();

		const onMessage = (event: MessageEvent): void => {
			if (event.source !== frame?.contentWindow || event.origin !== location.origin) return;
			const reply = readPlayerReply(event.data);
			if (reply === null || reply.seq !== sent) return;
			if (reply.type === 'mounted') {
				mounted = reply.scene;
				failure = null;
			} else {
				mounted = null;
				failure = `${reply.scene}: ${reply.message}`;
			}
		};
		addEventListener('message', onMessage);

		// 다시 읽는 동안 세대가 또 바뀌면, 다 읽은 뒤 마지막으로 알린 세대에 맞춰 다시 읽는다
		const sync = createGenerationSync({
			rendered: () => stage.generation?.id ?? null,
			refresh: async () => {
				await invalidateAll();
				await tick();
			}
		});
		const events = new EventSource('/events');
		events.addEventListener('build', (event: MessageEvent<string>) => {
			const build = readBuildEvent(event.data);
			if (build === null) return;
			live = build;
			if (build.ok) sync.built(build.generation);
		});

		return () => {
			removeEventListener('message', onMessage);
			events.close();
		};
	});
</script>

<main class="scenes">
	<section class="list" data-testid="scene-list" data-generation={stage.generation?.id ?? ''}>
		<h1>장면</h1>
		<ul>
			{#each scenes as scene (scene.id)}
				<li>
					<button
						type="button"
						data-testid="scene-item"
						data-scene-id={scene.id}
						aria-pressed={scene.id === current?.id}
						onclick={() => (selected = scene.id)}>{scene.id}</button
					>
				</li>
			{:else}
				<li class="empty">장면이 없다</li>
			{/each}
		</ul>
	</section>

	<section class="view">
		{#if errors.length > 0}
			<div class="build-error" data-testid="build-error" role="alert">
				<h2>빌드가 거절됐다</h2>
				<ul>
					{#each errors as error, i (i)}
						<li>
							<p class="where">
								<code>{error.rule}</code>
								{#if error.scene !== null}<span>{error.scene}</span>{/if}
							</p>
							<pre>{error.message}</pre>
						</li>
					{/each}
				</ul>
			</div>
		{/if}

		<div class="player">
			<iframe
				bind:this={frame}
				title="장면"
				src={playerSrc}
				data-testid="scene-player"
				data-mounted={mounted ?? undefined}
				onload={notePlayerDocument}
			></iframe>
		</div>

		{#if failure !== null}
			<p class="failure" data-testid="scene-failure" role="status">장면을 그리지 못했다. {failure}</p>
		{/if}
	</section>
</main>

<style>
	.scenes {
		display: grid;
		grid-template-columns: 220px minmax(0, 1fr);
		gap: 32px;
		padding: 32px;
		font-family: system-ui, -apple-system, 'Apple SD Gothic Neo', 'Noto Sans KR', sans-serif;
		color: #1b1b1b;
	}

	h1 {
		margin: 0 0 16px;
		font-size: 20px;
	}

	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.list ul {
		display: grid;
		gap: 4px;
	}

	button {
		width: 100%;
		padding: 8px 12px;
		border: 1px solid #d4d4d4;
		background: #fff;
		color: inherit;
		font: inherit;
		font-size: 14px;
		text-align: left;
		cursor: pointer;
	}

	button:hover {
		background: #f3f3f3;
	}

	button[aria-pressed='true'] {
		border-color: #1b1b1b;
		background: #1b1b1b;
		color: #fff;
	}

	.empty {
		color: #666;
		font-size: 14px;
	}

	.view {
		display: grid;
		gap: 16px;
		align-content: start;
	}

	/* 흰 장면이 흰 화면에 묻히지 않게 무대의 가장자리를 사방 같은 선으로 보인다 */
	.player {
		aspect-ratio: 16 / 9;
		border: 1px solid #d4d4d4;
		background: #111;
	}

	iframe {
		display: block;
		width: 100%;
		height: 100%;
		border: 0;
	}

	.build-error {
		padding: 16px 20px;
		border: 1px solid #b3261e;
		background: #fdf0ef;
		color: #5c1410;
	}

	.build-error h2 {
		margin: 0 0 8px;
		font-size: 16px;
	}

	.build-error li + li {
		margin-top: 12px;
	}

	.where {
		display: flex;
		gap: 12px;
		margin: 0;
		font-size: 14px;
	}

	pre {
		margin: 4px 0 0;
		font-family: ui-monospace, 'SF Mono', Menlo, monospace;
		font-size: 13px;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}

	.failure {
		margin: 0;
		font-size: 14px;
		color: #5c1410;
	}
</style>
