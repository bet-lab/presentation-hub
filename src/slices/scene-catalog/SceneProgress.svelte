<!-- 실제 멈춤점은 눈금으로만 쓴다. 한 손잡이로 멈춤점 사이까지 움직인다. -->
<script lang="ts">
	import { Slider } from 'bits-ui';
	import { Button } from '$hub-ui/ui/button/index.ts';

	let { progress = $bindable(), beats }: { progress: number; beats: number[] | null } = $props();
	const percent = $derived(Math.round(progress * 100) + '%');
</script>

<div class="grid items-center gap-1 rounded-md border bg-background px-pane py-1.5 md:flex md:gap-page">
	<div class="flex items-center gap-field">
		<span class="font-semibold">진행도</span>
		<output class="w-11 text-right font-mono text-2xs tabular-nums">{percent}</output>
	</div>
	<div class="flex min-w-0 flex-1 items-center gap-5">
		<Button variant="outline" class="min-w-11" onclick={() => (progress = 0)}>처음</Button>
		<Slider.Root
			type="single"
			onpointerdown={(event) => {
				// 무대 안에서 놓아도 bits-ui가 듣는 허브 문서로 pointerup이 돌아온다.
				if (event.button === 0) event.currentTarget.setPointerCapture(event.pointerId);
			}}
			class="relative flex h-control min-w-0 flex-1 touch-none items-center select-none"
			min={0} max={1} step={0.01} thumbPositioning="exact" bind:value={progress}
		>
			<span class="pointer-events-none relative h-1 w-full rounded-full bg-border">
				<Slider.Range class="absolute h-full rounded-full bg-selected" />
				{#each beats ?? [] as beat, index (index)}
					<span
						data-beat={beat}
						aria-hidden="true"
						class="absolute top-1/2 h-2.5 w-px -translate-x-1/2 -translate-y-1/2 bg-muted-foreground"
						style:left={beat * 100 + '%'}
					></span>
				{/each}
			</span>
			<Slider.Thumb
				index={0} aria-label="진행도" aria-valuetext={percent}
				class="size-4 rounded-full border-2 border-selected bg-background outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
			/>
		</Slider.Root>
		<Button variant="outline" class="min-w-11" onclick={() => (progress = 1)}>끝</Button>
	</div>
</div>
