<script lang="ts">
	import InitThrowChild from './init-throw-child.svelte';
	import type { SceneInput } from '../contract.ts';
	import { stray } from './stray.svelte.ts';

	type Props = { onRun: () => void; failInit: boolean };

	// 시험용 장면: stray.count 를 읽는 효과와 글을 만든 뒤, failInit 이면 자식 컴포넌트의 초기화가 던져 mount 가 도중에 실패한다
	let input: SceneInput<Props> = $props();

	$effect(() => {
		void stray.count;
		input.props.onRun();
	});
	$effect.pre(() => {
		void stray.count;
		input.props.onRun();
	});
</script>

{stray.count}
{#if input.props.failInit}
	<InitThrowChild />
{/if}
