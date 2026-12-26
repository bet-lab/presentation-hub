<!-- 비교하는 덱이 지금 쓰는 테마에는 그렇다고 적고, 다른 테마에는 그 덱의 테마로 바꾸는 단추를 둔다. -->
<script lang="ts">
	import { Button } from '$hub-ui/ui/button/index.ts';
	import type { ThemeMeta } from './theme.wire.ts';

	let { theme, using, locked, applying, use }: {
		theme: ThemeMeta;
		/** 그 덱이 지금 쓰는 테마의 id */
		using: string;
		/** 이 덱을 저장할 수 없거나 이 테마로 그릴 수 없거나 바꾸는 중이다 */
		locked: boolean;
		/** 이 테마를 그 덱에 적용하고 있다. 저장이 끝날 때까지 몇 초 걸린다 */
		applying: boolean;
		use: () => void;
	} = $props();
	const label = $derived(applying ? '적용 중' : '이 덱에 쓰기');
</script>

{#if using === theme.id}
	<span class="rounded-sm bg-accent px-1.5 py-0.5 text-2xs font-medium" data-using={theme.id}>지금 쓰는 테마</span>
{:else}
	<!-- 「적용 중」이 더 짧다. 폭이 줄면 옆의 단추가 윗줄로 올라가 아래 그림이 움직인다 -->
	<Button variant="outline" disabled={locked} data-use={theme.id} aria-busy={applying} aria-label={`${label} · ${theme.name}`}
		class={['min-w-21', applying && 'disabled:opacity-100']} onclick={use}>{label}</Button>
{/if}
