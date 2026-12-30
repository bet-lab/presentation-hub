<!-- 실험이 바꾼 구간을 지금과 나란히 보고, 합치거나 고칠 점을 모아 돌려보내는 화면. 실험이 바뀌면 처음부터 새로 읽는다 -->
<script lang="ts">
	import { untrack, type ComponentProps } from 'svelte';
	import { provideScope, type ScopeParts } from './review-scope.svelte.ts';
	import ReviewScreen from './ReviewScreen.svelte';

	type Screen = ComponentProps<typeof ReviewScreen>;
	let { name, register, ...input }: Omit<Screen, 'register'> & { register: ScopeParts & { place: Screen['register'] } } = $props();
	provideScope(untrack(() => register));
</script>

{#key name}<ReviewScreen {name} register={register.place} {...input} />{/key}
