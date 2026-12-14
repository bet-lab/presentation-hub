<script lang="ts">
	import type { SceneInput } from '../contract.ts';

	type Props = { src: string; onRun: () => void };

	// 시험용 장면: props 와 canvas 만 읽는 효과가 몇 번 도는지 센다
	let input: SceneInput<Props> = $props();

	$effect(() => {
		void input.props.src;
		void input.canvas.height;
		input.props.onRun();
	});
</script>

{input.progress}
