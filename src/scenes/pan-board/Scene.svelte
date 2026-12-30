<script lang="ts">
	import { tick } from 'svelte';
	import { followClip, mediaReady, mediaUrl, useHold, type Clip, type SceneInput } from '@presentation-hub/scene-kit';

	let { props, progress, time, phase, mode, canvas }: SceneInput = $props();
	const hold = useHold();

	const title = $derived(typeof props.title === 'string' ? props.title : '');
	const steps = $derived(
		Array.isArray(props.steps) ? props.steps.map((step) => (typeof step === 'string' ? step : '')) : []
	);
	const src = $derived(typeof props.clip === 'string' ? mediaUrl(props.clip) : '');
	const caption = $derived(typeof props.caption === 'string' ? props.caption : '');

	// 보드의 칸: 단계마다 한 칸, 영상이 있으면 끝에 한 칸. 진행도 0~1 이 첫 칸에서 끝 칸까지 옮겨 간다
	const stations = $derived(steps.length + (src === '' ? 0 : 1));
	const shown = $derived(Math.min(1, Math.max(0, progress)));
	// 띠의 자리를 논리 캔버스의 1/4px(칸 간격 600px 의 1/2400) 단위로 맞춘다. 멈추기 직전의 이동이 이보다 훨씬 작으면
	// Chrome 이 띠를 다시 그리지 않아, 멈춘 화면의 글과 테두리가 한 프레임 앞의 자리에 남는다
	const pan = $derived(stations > 1 ? Math.round(shown * (stations - 1) * 2400) / 2400 : 0);
	const ticks = $derived(Array.from({ length: stations }, (_, i) => i));

	// 영상 요소. 자리 표시로 바뀌어 영상이 내려가면 다시 null 이 된다
	let video: HTMLVideoElement | null = $state(null);
	let clip: Clip | undefined = $state.raw();
	// 읽지 못한 영상의 열쇠(방식과 주소). 지금 열쇠와 같은 동안에는 영상 자리에 자리 표시를 둔다
	let unread = $state('');
	const key = $derived(`${mode}\n${src}`);

	// 방식이나 주소가 바뀌면 앞의 실패를 잊고 새로 읽는다
	$effect(() => {
		if (unread !== '' && unread !== key) unread = '';
	});

	/**
	 * 영상의 일(loading)을 준비에 건다. 읽지 못하면 캡처에서는 준비가 실패로 끝나고, 발표와 편집에서는 영상을 자리 표시로
	 * 바꾼 뒤에 준비된다. 돌려주는 함수를 부른 뒤(효과가 다시 돌거나 내려간 뒤)에 온 실패는 자리 표시로 바꾸지 않는다
	 */
	const holdMedia = (loading: Promise<void>): (() => void) => {
		const from = key;
		let live = true;
		hold(
			mediaReady(loading, mode).then(async (read) => {
				if (read || !live) return;
				unread = from;
				await tick();
			})
		);
		return () => {
			live = false;
		};
	};

	// 영상 요소와 주소가 정해지면 영상을 붙이고, 바뀌거나 영상이 내려가거나 장면이 내려가면 놓는다
	$effect(() => {
		if (video === null || src === '') return;
		const current = followClip(video, src);
		clip = current;
		return () => {
			current.stop();
			clip = undefined;
		};
	});

	// 붙인 영상의 첫 프레임을 읽을 때까지 준비를 미룬다
	$effect(() => {
		if (clip === undefined) return;
		return holdMedia(clip.read);
	});

	// 입력마다 영상을 장면 시각에 맞추고, 그 입력의 일이 끝날 때까지 준비를 미룬다. 첫 프레임 뒤에 탐색이나 디코딩이 실패한
	// 것도 읽지 못한 것으로 센다
	$effect(() => {
		if (clip === undefined) return;
		return holdMedia(clip.follow(time, phase !== 'idle'));
	});
</script>

<!--
	논리 캔버스 px 로 그린다. 위에서부터 제목, 보드, 진행 줄이다. 제목 자리와 간격, 바깥 여백은 테마의 배치 값을 따른다.
	보드는 칸을 가로로 늘어놓은 띠를 진행도만큼 옮겨, 지금 칸을 왼쪽 여백 자리에 놓는다. 단계 칸, 진행 줄의 채움과 눈금은
	진행도만으로 정해지므로 data-progress-part 를 단다. 영상 칸은 장면 시각으로 흐르고, 진행 줄의 표지는 계속 맥박친다
-->
<section
	class="board-scene"
	style:width="{canvas.width}px"
	style:height="{canvas.height}px"
	style:--scene-pan={pan}
>
	<h2 data-anchor="heading" data-object-from={title.trim() ? '/title' : undefined}>{title}</h2>

	<div class="board">
		<ol class="strip">
			{#each steps as step, i (i)}
				<li
					class="station step"
					class:current={Math.abs(pan - i) < 0.5}
					data-progress-part="station-{i + 1}"
					style:--scene-index={i}
				>
					<span class="number">{String(i + 1).padStart(2, '0')}</span>
					<span
						class="text"
						data-object={step.trim() ? '단계' : undefined}
						data-object-id={step.trim() ? i + 1 : undefined}
						data-object-from={step.trim() ? `/steps/${i}` : undefined}
					>{step}</span>
				</li>
			{/each}
			{#if src !== ''}
				<li class="station clip" style:--scene-index={steps.length}>
					{#if unread === key}
						<div class="unread" data-media-unread data-object-from="/clip"></div>
					{:else}
						<div class="screen" data-object-from="/clip">
							<video bind:this={video} width="640" height="360" muted loop playsinline preload="auto" data-object-설명={caption || undefined}></video>
						</div>
					{/if}
					<p class="caption" data-object-from={caption.trim() ? '/caption' : undefined}>{caption}</p>
				</li>
			{/if}
		</ol>
	</div>

	<div class="rail">
		<div class="fill" data-progress-part="rail" style:width="{shown * 100}%"></div>
		{#each ticks as i (i)}
			<span
				class="tick"
				class:passed={i <= pan + 0.001}
				data-progress-part="tick-{i + 1}"
				style:left="{stations > 1 ? (i / (stations - 1)) * 100 : 0}%"
			></span>
		{/each}
		<span class="beacon" style:left="{shown * 100}%">
			<span class="pulse"></span>
		</span>
	</div>
</section>

<style>
	.board-scene {
		--scene-pan: 0;
		--scene-step: 600px;
		--scene-card: 520px;
		box-sizing: border-box;
		display: grid;
		grid-template-rows: auto minmax(0, 1fr) auto;
		row-gap: var(--layout-title-gap);
		padding: var(--layout-title-top) 0 var(--layout-margin-bottom);
		overflow: hidden;
		background: var(--color-slide-bg);
	}

	h2 {
		justify-self: var(--layout-title-align);
		box-sizing: border-box;
		max-width: calc(var(--layout-title-max-width) + var(--layout-margin-left) + var(--layout-margin-right));
		margin: 0;
		padding: 0 var(--layout-margin-right) 0 var(--layout-margin-left);
		font-family: var(--font-heading);
		font-size: var(--font-size-xl);
		font-weight: var(--font-weight-title);
		line-height: var(--leading-title-content);
		letter-spacing: var(--tracking-title-content);
		text-align: var(--layout-title-align);
		white-space: pre-line;
		word-break: keep-all;
		text-wrap: balance;
		color: var(--color-text-primary);
	}

	.board {
		position: relative;
		overflow: hidden;
	}

	.strip {
		position: absolute;
		inset: 0;
		margin: 0;
		padding: 0;
		list-style: none;
		transform: translateX(calc(var(--scene-pan) * var(--scene-step) * -1));
	}

	.station {
		--scene-index: 0;
		position: absolute;
		top: 50%;
		left: calc(var(--layout-margin-left) + var(--scene-index) * var(--scene-step));
		box-sizing: border-box;
		transform: translateY(-50%);
		border: 2px solid var(--color-border);
		border-radius: var(--radius-lg);
		background: var(--color-surface);
	}

	.step {
		display: grid;
		gap: var(--gap-md);
		width: var(--scene-card);
		padding: var(--spacing-8);
	}

	.step.current {
		/* 굵어진 만큼 안쪽 여백을 줄여 글의 자리를 지킨다 */
		padding: calc(var(--spacing-8) - 2px);
		border-width: 4px;
		border-color: var(--color-accent);
	}

	.number {
		font-family: var(--font-mono);
		font-size: var(--font-size-lg);
		font-weight: var(--font-weight-semibold);
		font-variant-numeric: tabular-nums;
		color: var(--color-text-primary);
	}

	.current .number {
		color: var(--color-accent);
	}

	.text {
		font-size: var(--font-size-xl);
		font-weight: var(--font-weight-medium);
		line-height: var(--leading-snug);
		word-break: keep-all;
		text-wrap: balance;
		color: var(--color-text-primary);
	}

	.clip {
		display: flex;
		align-items: flex-end;
		gap: var(--gap-lg);
		width: calc(100% - var(--layout-margin-left) - var(--layout-margin-right));
		padding: var(--spacing-6);
	}

	/* 읽지 못한 영상의 자리(.unread)는 영상이 놓일 크기 그대로 비워 둔다 */
	.screen,
	.unread {
		flex: none;
		width: 640px;
		height: 360px;
		border-radius: var(--radius-sm);
	}

	.unread {
		box-sizing: border-box;
		border: 1px solid var(--color-border);
		background: var(--color-slide-bg);
	}

	/*
		영상 뒤의 바탕은 영상 요소의 배경이 아니라 밑에 깔린 상자로 그린다. WebKit 은 영상 요소의 배경을 그리지 않을 때가 있어,
		픽셀 경계에 걸친 영상의 가장자리가 같은 멈춤 화면에서도 달라진다
	*/
	.screen {
		position: relative;
	}

	.screen::before {
		content: '';
		position: absolute;
		inset: 0;
		border-radius: inherit;
		background: var(--color-slide-bg);
	}

	video {
		position: relative;
		display: block;
		width: 100%;
		height: 100%;
		border-radius: inherit;
	}

	.caption {
		margin: 0;
		font-size: var(--font-size-md);
		line-height: var(--leading-normal);
		word-break: keep-all;
		color: var(--color-text-secondary);
	}

	.rail {
		position: relative;
		height: 4px;
		margin: var(--spacing-2) var(--layout-margin-right) var(--spacing-2) var(--layout-margin-left);
		border-radius: var(--radius-full);
		background: var(--color-border);
	}

	.fill {
		height: 100%;
		border-radius: var(--radius-full);
		background: var(--color-accent);
	}

	.tick,
	.beacon {
		position: absolute;
		top: 50%;
		border-radius: var(--radius-full);
		transform: translate(-50%, -50%);
	}

	.tick {
		width: 8px;
		height: 8px;
		background: var(--color-border);
	}

	.tick.passed {
		background: var(--color-accent);
	}

	.beacon {
		width: 16px;
		height: 16px;
		background: var(--color-accent);
	}

	.pulse {
		position: absolute;
		inset: 0;
		border-radius: var(--radius-full);
		background: var(--color-accent);
		animation: pulse 1.8s ease-out infinite;
	}

	@keyframes pulse {
		from {
			opacity: 0.5;
			transform: scale(1);
		}

		to {
			opacity: 0;
			transform: scale(2.6);
		}
	}
</style>
