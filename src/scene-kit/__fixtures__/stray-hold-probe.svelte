<script lang="ts">
	import type { SceneInput } from '../contract.ts';
	import { useHold } from '../svelte-scene.svelte.ts';
	import { stray } from './stray.svelte.ts';

	// 시험용 장면: 입력이 아니라 stray.count 를 읽는 효과에서 hold 를 부른다.
	// stray.count 를 바꾸면 이 효과는 이 장면의 mount·update 밖(다른 장면의 그리기)에서 돈다
	let input: SceneInput<{ label: string }> = $props();
	const hold = useHold();

	$effect(() => {
		if (stray.count > 0) hold(Promise.resolve());
	});
</script>

{input.props.label}
