<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';
	import Picture from './Picture.svelte';
	import { columnsFor } from './rows.ts';

	let { props, mode, canvas }: SceneInput = $props();

	const title = $derived(typeof props.title === 'string' ? props.title : '');
	const pictures = $derived(
		(Array.isArray(props.pictures) ? props.pictures : []).map((item: unknown) => {
			const { src, caption } = typeof item === 'object' && item !== null ? (item as Record<string, unknown>) : {};
			return { src: typeof src === 'string' ? src : '', caption: typeof caption === 'string' ? caption : '' };
		})
	);
	/** 그림마다의 가로세로 비. 그림이 풀리기 전에는 4:3 으로 본다 */
	const ratios: number[] = $state([]);
	const shapes = $derived(pictures.map((_, i) => ratios[i] ?? 4 / 3));
	// 제목 한 줄과 여백을 뺀 어림이다. 한 줄의 장 수만 고르고, 그림의 크기는 실제 남은 자리에서 정해진다
	const columns = $derived(columnsFor(shapes, { width: canvas.width - 160, height: canvas.height - 260, gap: 32, caption: 48 }));
	const rows = $derived(Math.ceil(pictures.length / columns));
	/** 줄마다 가장 세로로 긴 그림의 비. 그 줄의 높이가 된다 */
	const tallest = $derived(Array.from({ length: rows }, (_, row) => Math.min(...shapes.slice(row * columns, (row + 1) * columns))));
	/** 그림 i 의 표시. 한 장뿐이면 달지 않는다 */
	const markOf = (i: number): string => (pictures.length > 1 ? `(${String.fromCharCode(97 + i)})` : '');
</script>

<!--
	논리 캔버스 px 로 그린다. 제목은 제목 자리에, 그림은 제목 아래에 남은 자리의 세로 가운데에 같은 너비의 칸으로 놓는다. 한 줄의
	장 수는 그림의 비율에서 그림이 가장 크게 보이는 쪽을 고른다. 한 줄의 그림은 아래 끝을, 설명은 위 끝을 맞춘다. 진행도와 무관한
	낱장이라 data-progress-part 를 달지 않는다
-->
<section class="image-grid" style:width="{canvas.width}px" style:height="{canvas.height}px">
	<h2 data-object-from={title.trim() ? '/title' : undefined}>{title}</h2>
	<div class="room">
		<div
			class="pictures"
			style:--scene-columns={columns}
			style:--scene-tracks={columns * 3}
			style:grid-template-rows={tallest.map((ratio) => `minmax(0, calc(var(--scene-cell) / ${ratio} + 2px)) auto`).join(' ')}
		>
			{#each pictures as { src, caption }, i (i)}
				{const mark = $derived(markOf(i))}
				{const hasCaption = $derived(caption.trim() !== '')}
				<figure>
					<Picture {src} {caption} {mark} from="/pictures/{i}/src" {mode} bind:ratio={() => shapes[i] ?? 4 / 3, (value) => (ratios[i] = value)} />
					<figcaption class:followed={i < (rows - 1) * columns}>
						{#if mark !== ''}<span class="mark">{mark}</span>{/if}
						{#if caption !== ''}
							<span
								data-object={hasCaption ? '그림 설명' : undefined}
								data-object-id={hasCaption ? i + 1 : undefined}
								data-object-from={hasCaption ? `/pictures/${i}/caption` : undefined}
								data-object-표시={hasCaption && mark ? mark : undefined}
							>{caption}</span>
						{/if}
					</figcaption>
				</figure>
			{/each}
		</div>
	</div>
</section>

<style>
	.image-grid {
		box-sizing: border-box;
		display: grid;
		grid-template-rows: auto minmax(0, 1fr);
		row-gap: var(--layout-title-gap);
		padding: var(--layout-title-top) var(--layout-margin-right) var(--layout-margin-bottom) var(--layout-margin-left);
		background: var(--color-slide-bg);
	}

	h2 {
		justify-self: var(--layout-title-align);
		max-width: var(--layout-title-max-width);
		margin: 0;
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

	.room {
		container-type: size;
		min-height: 0;
	}

	/* 줄마다 그림 줄과 설명 줄을 둔다. 그림 줄은 그 줄에서 가장 긴 그림의 높이까지만 커지고, 모자라면 함께 줄어든다. 그 높이는 칸의
	   너비가 모두 같다고 보고 셈하므로, 편집기가 두 단으로 읽어 단 비율을 바꾸지 않게 그림 한 칸을 세 줄기로 나눈다 */
	.pictures {
		--scene-gap: var(--gap-md);
		--scene-cell: ((100cqw - (var(--scene-columns) - 1) * var(--scene-gap)) / var(--scene-columns));
		display: grid;
		grid-template-columns: repeat(var(--scene-tracks), minmax(0, 1fr));
		align-content: safe center;
		column-gap: var(--scene-gap);
		height: 100%;
	}

	figure {
		display: grid;
		grid-row: span 2;
		grid-column: span 3;
		grid-template-rows: subgrid;
		margin: 0;
	}

	figcaption {
		display: flex;
		gap: var(--spacing-2);
		justify-content: center;
		padding-top: var(--spacing-3);
		font-size: var(--font-body-small);
		line-height: var(--leading-normal);
		word-break: keep-all;
		text-wrap: pretty;
		color: var(--color-text-secondary);
	}

	/* 다음 줄의 그림과 떨어뜨린다 */
	figcaption.followed {
		padding-bottom: var(--gap-sm);
	}

	.mark {
		flex: none;
		font-weight: var(--font-weight-semibold);
		color: var(--color-text-primary);
	}
</style>
