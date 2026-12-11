<script lang="ts">
	// 장면 하나를 논리 캔버스(폭 1280)로 그리고 width 에 맞춰 줄인다.
	// 장면 코드를 불러오지 못하거나 그리다 오류가 나면 이 칸에만 알린다. 개발 서버에서는 그 장면의
	// 파일이 바뀌기를 기다렸다가 다시 불러온다.
	import { untrack, type Component } from 'svelte';
	import type { ErrorPayload } from 'vite';
	import type { SceneEntry } from 'virtual:scenes';
	import type { Canvas, Mode, Phase, SceneComponentProps } from '#lib/scene-kit/index.ts';

	type Props = {
		entry: SceneEntry;
		props: Record<string, unknown>;
		progress: number;
		time: number;
		seed: number;
		phase?: Phase;
		mode: Mode;
		canvas: Canvas;
		width: number;
		move?: number;
		onready?: (move: number) => void;
		onfail?: (move: number, reason: string) => void;
	};

	let {
		entry,
		props,
		progress,
		time,
		seed,
		phase = 'active',
		mode,
		canvas,
		width,
		move = 0,
		onready,
		onfail
	}: Props = $props();

	type Status =
		| { kind: 'loading' }
		| { kind: 'ready'; Scene: Component<SceneComponentProps> }
		| { kind: 'failed'; reason: string };

	let status = $state<Status>({ kind: 'loading' });
	// 불러오기마다 번호를 붙인다. 늦게 끝난 앞 불러오기의 결과는 버린다.
	let attempt = 0;

	const scale = $derived(width / canvas.w);

	function fail(reason: string): void {
		status = { kind: 'failed', reason };
		onfail?.(move, reason);
	}

	function reasonOf(e: unknown): string {
		return e instanceof Error ? e.message : String(e);
	}

	async function load(target: SceneEntry, bust?: number): Promise<void> {
		const n = ++attempt;
		try {
			const [def, Scene] = await Promise.all([target.def(), target.component(bust)]);
			// 폴더 이름이 id다. scene.ts 의 id 가 다르면 그리지 않는다.
			if (def.id !== target.id)
				throw new Error(`scene.ts 의 id 가 폴더 이름과 다르다: scene.ts 는 ${def.id}, 폴더는 ${target.id}`);
			if (n === attempt) status = { kind: 'ready', Scene };
		} catch (e) {
			if (n === attempt) fail(reasonOf(e));
		}
	}

	// entry 가 바뀌면(장면 목록이 새로 왔을 때) 다시 불러온다.
	$effect(() => {
		const target = entry;
		untrack(() => void load(target));
		// 내려가거나 entry 가 바뀌면 앞 불러오기의 결과를 버린다.
		return () => {
			attempt++;
		};
	});

	// 개발 서버에서, 이 장면이 쓰는 파일을 서버가 변환하지 못하면(연 채로 고치다 컴파일 오류를 낸 경우 등) 이 칸을
	// 실패로 둔다. 브라우저는 앞서 받은 코드로 계속 그리고 오류 덮개는 꺼 두었으므로, 이 칸이 유일한 알림이다.
	// 오류는 서버가 바뀐 파일을 HMR로 처리할 때와 이 칸이 장면 코드를 받을 때 모두 vite:error 로 온다.
	// 이 장면 폴더의 파일이거나, 장면 플러그인이 그 파일을 부르는 장면으로 이 장면을 적은(err.sceneIds) 오류다.
	$effect(() => {
		const hot = import.meta.hot;
		const { dir, id } = entry;
		if (!hot || !dir) return;
		const broke = (payload: ErrorPayload) => {
			const file = payload.err.id?.split('?', 1)[0];
			const named: unknown = payload.err.sceneIds;
			if (!file?.startsWith(`${dir}/`) && !(Array.isArray(named) && named.includes(id))) return;
			// 그사이 끝나는 불러오기의 결과로 이 실패를 덮지 않는다. 다시 불러오기는 아래 파일 변경이 맡는다.
			attempt++;
			// 이미 실패한 칸이면 까닭만 서버의 것으로 바꾸고 onfail 은 다시 부르지 않는다.
			if (status.kind === 'failed') status = { kind: 'failed', reason: payload.err.message };
			else fail(payload.err.message);
		};
		hot.on('vite:error', broke);
		return () => hot.off('vite:error', broke);
	});

	// 개발 서버에서, 실패한 칸은 그 장면의 파일이 바뀌기를 기다렸다가 다시 불러온다.
	// 숫자를 주면 주소에 ?t=<그 수> 가 붙어 브라우저가 기억한 실패를 비켜 간다.
	$effect(() => {
		const hot = import.meta.hot;
		if (!hot || status.kind !== 'failed') return;
		const target = entry;
		const retry = (data: { id?: unknown } | undefined) => {
			if (data?.id === target.id) void load(target, Date.now());
		};
		hot.on('ph:scene-changed', retry);
		return () => hot.off('ph:scene-changed', retry);
	});
</script>

<div class="frame" data-state={status.kind} style:width="{width}px" style:height="{canvas.h * scale}px">
	{#if status.kind === 'failed'}
		<div class="failure" role="alert">
			<p>장면을 그리지 못했습니다: {entry.id}</p>
			<p class="reason">{status.reason}</p>
		</div>
	{:else if status.kind === 'ready'}
		{@const Scene = status.Scene}
		<div class="canvas" style:width="{canvas.w}px" style:height="{canvas.h}px" style:transform="scale({scale})">
			<!-- 그리는 중의 오류는 이 칸에 가둔다. 실패한 칸이 되면 위의 알림을 보이고 다시 불러오기를 기다린다. -->
			<svelte:boundary onerror={(e) => fail(reasonOf(e))}>
				<Scene
					{progress}
					{time}
					{props}
					{phase}
					{mode}
					{seed}
					{canvas}
					{move}
					ready={(m) => onready?.(m)}
					fail={(m, reason) => onfail?.(m, reason)}
				/>
			</svelte:boundary>
		</div>
	{/if}
</div>

<style>
	.frame {
		position: relative;
		overflow: hidden;
	}

	.canvas {
		position: absolute;
		top: 0;
		left: 0;
		transform-origin: 0 0;
	}

	.failure {
		box-sizing: border-box;
		height: 100%;
		padding: 12px;
		border: 1px solid currentColor;
	}

	.failure p {
		margin: 0;
	}

	.failure .reason {
		margin-top: 8px;
		overflow-wrap: anywhere;
		font-size: 13px;
	}
</style>
