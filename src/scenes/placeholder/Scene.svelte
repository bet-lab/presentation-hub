<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';

	let { props, canvas }: SceneInput = $props();

	const name = $derived(typeof props.name === 'string' ? props.name : '');
	const note = $derived(typeof props.note === 'string' ? props.note : '');
</script>

<!--
	논리 캔버스 px 로 그린다. 바깥 여백 안을 사방이 같은 점선 테두리로 두르고, 가운데에 들어갈 것의 이름과 설명을 놓는다.
	진행도와 무관한 낱장이라 data-progress-part 를 달지 않는다
-->
<section class="placeholder" style:width="{canvas.width}px" style:height="{canvas.height}px">
	<div class="frame">
		<p class="name" data-object-from={name.trim() ? '/name' : undefined}>{name}</p>
		<p class="note" data-object-from={note.trim() ? '/note' : undefined}>{note}</p>
	</div>
</section>

<style>
	.placeholder {
		box-sizing: border-box;
		display: grid;
		padding: var(--layout-margin-top) var(--layout-margin-right) var(--layout-margin-bottom) var(--layout-margin-left);
		background: var(--color-slide-bg);
	}

	.frame {
		box-sizing: border-box;
		display: grid;
		align-content: center;
		justify-items: center;
		gap: var(--gap-md);
		padding: var(--spacing-12);
		border: 2px dashed var(--color-border);
		border-radius: var(--radius-lg);
		background: var(--color-surface);
		text-align: center;
	}

	p {
		max-width: var(--layout-title-max-width);
		margin: 0;
		word-break: keep-all;
		text-wrap: balance;
	}

	.name {
		font-family: var(--font-heading);
		font-size: var(--font-size-4xl);
		font-weight: var(--font-weight-title);
		line-height: var(--leading-title-content);
		letter-spacing: var(--tracking-title-content);
		color: var(--color-text-primary);
	}

	.note {
		font-size: var(--font-size-lg);
		line-height: var(--leading-normal);
		color: var(--color-text-secondary);
	}
</style>
