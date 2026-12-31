<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';
	import type { Props } from './scene.ts';
	import Media from './Media.svelte';
	import Editor, { whole, type SentTool } from './Editor.svelte';

	// 덱과 단독 장면의 JSON 속성으로는 이 키를 만들 수 없다. 무대가 편집용 update에서만 붙인다.
	const toolKey = Symbol.for('presentation-hub.free-layout-tool');
	let { props, progress, time, phase, mode, canvas }: SceneInput<Props & { [toolKey]?: SentTool }> = $props();
	const sent = $derived(mode === 'edit' && phase === 'active' ? props[toolKey] : undefined);
	const tool = $derived(sent && whole(sent));
</script>

<!-- 무대가 등장 번호를 이 구간의 진행도로 바꿔 준다. 목록의 뒤 상자가 앞 상자를 덮는다. -->
<div class="free-layout" style:width="{canvas.width}px" style:height="{canvas.height}px">
	{#each props.boxes as box, index (index)}
		{@const visible = progress >= box.appear}
		{@const heading = box.kind === 'text' && box.font === '--font-heading'}
		<svelte:element
			this={heading ? 'h1' : 'div'}
			class="box"
			class:copy={box.kind === 'text'}
			class:heading
			class:mono={box.kind === 'text' && box.font === '--font-mono'}
			class:shape={box.kind === 'shape'}
			class:ellipse={box.kind === 'shape' && box.shape === 'ellipse'}
			data-box={index}
			data-object-from="/boxes/{index}"
			data-object-상자={box.kind === 'text' || box.kind === 'shape' ? index + 1 : undefined}
			data-object-모양={box.kind === 'shape' ? box.shape : undefined}
			data-layout-serial={tool?.picks.includes(index) ? tool.serial : undefined}
			data-kind={box.kind}
			data-progress-part={box.appear > 0 && box.kind !== 'video' ? `box-${index}` : undefined}
			hidden={!visible}
			aria-hidden={box.kind === 'shape' ? 'true' : undefined}
			style:left="{box.x}px"
			style:top="{box.y}px"
			style:width="{box.width}px"
			style:height="{box.height}px"
			style:transform="rotate({box.rotation}deg)"
			style:color={box.kind === 'text' ? `var(${box.color})` : undefined}
			style:background-color={box.kind === 'shape' ? `var(${box.fill})` : undefined}
			style:border-color={box.kind === 'shape' ? `var(${box.stroke})` : undefined}
		>
			{#if box.kind === 'text'}
				{box.text}
			{:else if box.kind === 'image' || box.kind === 'video'}
				{#key `${mode}:${box.kind}:${box.src}`}
					<Media {box} number={index + 1} {visible} {progress} {time} {phase} {mode} />
				{/key}
			{/if}
		</svelte:element>
	{/each}
	{#if tool}
		<Editor {tool} boxes={props.boxes} />
	{/if}
</div>

<style>
	.free-layout {
		position: relative;
		overflow: hidden;
		isolation: isolate;
		background: var(--color-slide-bg);
	}

	/* Chrome에서 늦게 도착한 그림만 다시 그리면 축소한 화소의 반올림이 달라진다.
	   캡처의 첫 화면은 그림을 모두 해독한 뒤 장면 전체를 함께 그린다. */
	.free-layout:has(:global(img[data-decoding])) {
		visibility: hidden;
	}

	.box {
		position: absolute;
		box-sizing: border-box;
		margin: 0;
		transform-origin: center;
	}

	.copy {
		overflow: hidden;
		font-family: var(--font-sans);
		font-size: var(--font-size-base);
		font-weight: var(--font-weight-body);
		line-height: var(--leading-normal);
		white-space: pre-line;
		word-break: keep-all;
		overflow-wrap: anywhere;
	}

	.heading {
		font-family: var(--font-heading);
		font-size: var(--font-size-xl);
		font-weight: var(--font-weight-title);
		line-height: var(--leading-tight);
		letter-spacing: var(--tracking-title-hero);
	}

	.mono {
		font-family: var(--font-mono);
		font-size: var(--font-body-small);
	}

	.shape {
		border: 1px solid;
	}

	.ellipse {
		border-radius: 50%;
	}
</style>
