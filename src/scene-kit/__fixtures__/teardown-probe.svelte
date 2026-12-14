<script lang="ts">
	import { onDestroy } from 'svelte';
	import type { SceneInput } from '../contract.ts';

	type Props = { failEffect?: boolean; failDestroy?: boolean };

	// 시험용 장면: 첫 효과와 내려갈 때(onDestroy)에 던지게 고를 수 있다
	let input: SceneInput<Props> = $props();
	const announce = () => input.props;
	const { failEffect, failDestroy } = announce();

	// 앞 효과가 정리 함수를 먼저 달아 둔 채 뒤 효과가 던진다
	$effect(() => () => {
		if (failDestroy) throw new Error('효과 정리가 던졌다');
	});
	$effect(() => {
		if (failEffect) throw new Error('효과가 던졌다');
	});
	onDestroy(() => {
		if (failDestroy) throw new Error('내려가다 던졌다');
	});
</script>

teardown
