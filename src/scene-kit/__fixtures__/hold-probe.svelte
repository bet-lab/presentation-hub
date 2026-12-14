<script lang="ts">
	import type { SceneInput } from '../contract.ts';
	import { useHold } from '../svelte-scene.svelte.ts';

	type Props = {
		label: string;
		holds: Promise<void>[];
		onHold?: (hold: (pending: Promise<void>) => void) => void;
		fail?: boolean;
	};

	// 시험용 장면: 입력이 바뀔 때마다 효과 안에서 props.holds 를 등록한다
	let input: SceneInput<Props> = $props();
	const hold = useHold();
	// 처음 값만 필요하므로 함수 안에서 읽는다
	const announce = () => input.props.onHold?.(hold);
	announce();

	$effect(() => {
		for (const pending of input.props.holds) hold(pending);
		if (input.props.fail) throw new Error('효과가 던졌다');
	});
</script>

{input.props.label}
