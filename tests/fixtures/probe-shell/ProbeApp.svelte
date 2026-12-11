<script lang="ts">
	// 구운 탐침의 발표 화면. 정지 자리 셋을 키와 발표자 보기의 명령으로 오가며 구운 장면을 그 자리의 값으로 그린다.
	// 발표 화면이 정본이다. 자리와 시계를 가지고, 바뀔 때마다 발표자 보기에 상태 전체를 보낸다(9.1절).
	import { scenes } from 'virtual:bake-scenes';
	import { createBakedMediaResolver, type BakedMediaPayload } from '#lib/engine/baked-media.ts';
	import SceneView from '#lib/engine/SceneView.svelte';
	import { createCommandGate } from '#lib/engine/presenter-link/gate.ts';
	import { parseHash, presentHash, presenterHash } from '#lib/engine/presenter-link/hash.ts';
	import { commandForKey } from '#lib/engine/presenter-link/keys.ts';
	import { acceptPresenter, type Link } from '#lib/engine/presenter-link/opener.ts';
	import type { Command, LinkMessage, PresenterState } from '#lib/engine/presenter-link/protocol.ts';
	import { randomToken } from '#lib/engine/presenter-link/token.ts';
	import { provideMedia, type Canvas } from '#lib/scene-kit/index.ts';
	import { LAST, STOPS, clampAt, progressAt } from './probe-data.ts';
	import { presenterFeaturesHere } from './presenter-window.ts';

	let { data, media, jsText }: { data: unknown; media: BakedMediaPayload; jsText: string } = $props();

	const CANVAS: Canvas = { w: 1280, h: 720 };
	const WIDTH = 640;
	// 재생 확인에서 재생하는 시간. 영상은 되풀이하지 않으므로 재생을 시작하는 자리 뒤에 이만큼 남아 있어야 한다.
	const PLAY_MS = 1500;

	// 장면 아래 트리에 매체 해석기를 건다. 구운 파일의 매체 표는 바뀌지 않으므로 해석기도 하나다.
	const resolve = $derived(createBakedMediaResolver(media.table, { videoAs: media.videoAs }));
	provideMedia((ref) => resolve(ref));

	const sceneProps = $derived(typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {});
	const title = $derived(typeof sceneProps.title === 'string' ? sceneProps.title : '');

	// 문서를 열 때 세션 토큰을 정한다. 주소에 있으면 그것을 이어 쓴다(다시 불러온 발표 화면).
	// 재시작 번호는 문서를 열 때마다 새로 만든다.
	const opened = parseHash(location.hash);
	const token = (opened.role === 'present' ? opened.token : null) ?? randomToken();
	const restart = randomToken();
	const startAt = clampAt(opened.role === 'present' ? opened.at : null);
	history.replaceState(history.state, '', presentHash(token, startAt));

	let at = $state(startAt);
	// 무대가 장면을 새 값으로 옮길 때마다 붙이는 번호(6.3절). 장면은 그 이동을 다 그리면 이 번호로 알린다.
	let move = $state(1);
	let ready = $state(false);
	let failure = $state<string | null>(null);
	// 지금 이동에서 아직 준비됨을 알리지 않은 장면. 화면에 쓰지 않으므로 반응형으로 두지 않는다.
	let pending = scenes.map((s) => s.id);
	// 지금 이동이 준비되거나 실패하면 부를 것
	let settleWaiters: (() => void)[] = [];

	// 상태 번호와 경과 시간의 기준 시각
	let rev = 0;
	let clockFrom = Date.now();

	function startMove(): void {
		move++;
		ready = false;
		failure = null;
		pending = scenes.map((s) => s.id);
	}

	function sceneReady(id: string, m: number): void {
		if (m !== move) return;
		pending = pending.filter((p) => p !== id);
		if (pending.length > 0) return;
		ready = true;
		for (const w of settleWaiters.splice(0)) w();
	}

	function sceneFail(id: string, m: number, reason: string): void {
		if (m !== move) return;
		failure = `${id}: ${reason}`;
		for (const w of settleWaiters.splice(0)) w();
	}

	function settled(): Promise<void> {
		return ready || failure !== null ? Promise.resolve() : new Promise((r) => settleWaiters.push(r));
	}

	// 자리를 옮긴다. 바뀌었으면 새 이동을 시작하고 주소의 해시를 고친다.
	function moveTo(next: number): void {
		const target = clampAt(next);
		if (target === at) return;
		at = target;
		rev++;
		startMove();
		history.replaceState(history.state, '', presentHash(token, target));
	}

	// ---- 발표자 보기와의 연결 ----

	const gate = createCommandGate();
	let link: Link | null = null;
	let linkState = $state<'none' | 'connecting' | 'open'>('none');
	let presenterWindow: Window | null = null;
	let blocked = $state(false);
	let stopAccepting: (() => void) | null = null;

	// 보낼 때마다 새로 만든 평범한 객체다. 박동은 마지막으로 보낸 이 객체를 그대로 다시 보낸다.
	function snapshot(): PresenterState {
		const now = Date.now();
		return { restart, rev, at, time: now, elapsedMs: now - clockFrom, total: STOPS.length };
	}

	function sendState(): void {
		link?.send({ t: 'state', state: snapshot() });
	}

	function apply(cmd: Command): void {
		switch (cmd.kind) {
			case 'next':
				return moveTo(at + 1);
			case 'prev':
				return moveTo(at - 1);
			case 'goto':
				return moveTo(cmd.at);
			case 'resetClock':
				clockFrom = Date.now();
				rev++;
				return;
		}
	}

	const handlers = {
		// 연결이 열리면 바로 지금 상태를 보낸다. 발표자 보기는 이 첫 상태를 받아야 연결이 열린 것으로 본다.
		link(l: Link): void {
			link = l;
			linkState = 'open';
			l.send({ t: 'state', state: snapshot() });
		},
		// 명령은 받은 차례대로 하나씩 처리하고, 처리할 때마다 상태 전체를 보낸다.
		message(m: LinkMessage): void {
			if (m.t !== 'cmd' || !gate.accept(m.cmd, restart)) return;
			apply(m.cmd);
			sendState();
		}
	};

	function allowLink(): void {
		stopAccepting ??= acceptPresenter(window, token, handlers);
	}

	// 연결을 닫고, allowLink 가 불릴 때까지 새 제안을 받지 않는다.
	function dropLink(): void {
		stopAccepting?.();
		stopAccepting = null;
		link = null;
		linkState = presenterWindow && !presenterWindow.closed ? 'connecting' : 'none';
	}

	$effect(() => {
		allowLink();
		return dropLink;
	});

	// 사용자의 키 입력이나 클릭 안에서 바로 부른다. 막히면 '발표자 보기 열기' 버튼을 보인다.
	// 탭이 아니라 따로 된 창을 발표 화면 창 옆에 청한다(presenter-window.ts). 같은 이름의 창이 있으면 새 창을 띄우지 않고
	// 그 창을 다시 쓴다(기능 문자열은 새 창을 만들 때만 쓰인다).
	function openPresenter(): void {
		const url = location.href.split('#', 1)[0] + presenterHash(token);
		const win = window.open(url, `ph-presenter-${token}`, presenterFeaturesHere());
		blocked = win === null;
		if (!win) return;
		presenterWindow = win;
		if (linkState === 'none') linkState = 'connecting';
	}

	function onkeydown(e: KeyboardEvent): void {
		// Ctrl·Cmd·Alt 를 누른 키는 브라우저의 것이다(Cmd+P 는 인쇄).
		if (e.ctrlKey || e.metaKey || e.altKey) return;
		const command = commandForKey(e);
		if (!command) return;
		e.preventDefault();
		if (command === 'presenter') return openPresenter();
		moveTo(command === 'next' ? at + 1 : command === 'prev' ? at - 1 : command === 'first' ? 0 : LAST);
		sendState();
	}

	// ---- 재생 확인 ----

	// src/types/test-globals.d.ts 의 PlayResult
	type PlayResult = Awaited<ReturnType<Window['__probe']['playCheck']>>;

	let stage = $state<HTMLElement>();
	let lastPlay = $state<PlayResult | null>(null);
	let playing: Promise<PlayResult> | null = null;

	function playCheck(): Promise<PlayResult> {
		playing ??= runPlayCheck().finally(() => (playing = null));
		return playing;
	}

	// 영상을 PLAY_MS 동안 재생하며 currentTime 이 앞으로 갔는지와 프레임 콜백 수를 잰다. 멈춘 뒤 같은 자리의 새 이동으로
	// 장면이 그 자리의 기준 시각으로 다시 탐색하게 하고, 그 이동이 끝나면 결과를 둔다.
	// 남은 영상이 PLAY_MS 보다 짧으면 재지 않고 실패로 둔다. 영상이 끝에 닿으면 남은 시간에는 프레임이 오지 않아, 재생이 늦게
	// 시작하는 기기에서 프레임 수가 우연히 모자란다(마지막 정지 자리는 0.5 초만 남는다).
	async function runPlayCheck(): Promise<PlayResult> {
		const video = stage?.querySelector('video');
		if (!video) throw new Error('구운 장면에 영상이 없다');
		lastPlay = null;
		const from = video.currentTime;
		const left = video.duration - from;
		let frames = 0;
		let playError: string | null = null;
		if (!(left * 1000 >= PLAY_MS)) {
			playError = `남은 영상(${left.toFixed(2)}초)이 재생 확인 시간(${PLAY_MS / 1000}초)보다 짧다`;
		} else {
			let frame: number | null = null;
			const count = () => {
				frame = video.requestVideoFrameCallback(() => {
					frames++;
					count();
				});
			};
			if (typeof video.requestVideoFrameCallback === 'function') count();
			try {
				await video.play();
				await new Promise((r) => setTimeout(r, PLAY_MS));
			} catch (e) {
				playError = `재생하지 못했다: ${e instanceof Error ? e.message : String(e)}`;
			}
			video.pause();
			if (frame !== null) video.cancelVideoFrameCallback(frame);
		}
		const result: PlayResult = { advanced: playError === null && video.currentTime > from, frames };
		startMove();
		await settled();
		failure ??= playError;
		lastPlay = result;
		return result;
	}

	window.__probe = {
		state: () => ({ at, ready, link: linkState, restart }),
		dropLink,
		allowLink,
		playCheck,
		lastPlay: () => lastPlay
	};
</script>

<svelte:window {onkeydown} />

<main>
	<h1>{title}</h1>
	<p class="probe-js">{jsText}</p>
	<p class="probe-css"></p>
	<p class="at" data-at={at}>{at + 1} / {STOPS.length}</p>
	<div class="stage" bind:this={stage}>
		{#each scenes as entry (entry.id)}
			<SceneView
				{entry}
				props={sceneProps}
				progress={progressAt(at)}
				time={STOPS[at]!.time}
				seed={0}
				mode="present"
				canvas={CANVAS}
				width={WIDTH}
				{move}
				onready={(m) => sceneReady(entry.id, m)}
				onfail={(m, reason) => sceneFail(entry.id, m, reason)}
			/>
		{/each}
	</div>
	<div class="controls">
		<button type="button" onclick={() => void playCheck()}>재생 확인</button>
		{#if blocked}
			<button type="button" onclick={() => openPresenter()}>발표자 보기 열기</button>
		{/if}
	</div>
	{#if failure}
		<p role="alert">{failure}</p>
	{/if}
</main>

<style>
	main {
		padding: 24px 32px;
	}

	h1 {
		margin: 0 0 8px;
		font-size: 24px;
	}

	p {
		margin: 0 0 8px;
	}

	.stage {
		margin: 16px 0;
	}

	.controls {
		display: flex;
		gap: 12px;
	}
</style>
