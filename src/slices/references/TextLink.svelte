<!-- 이름과 값을 적는 줄 안의 링크. 손가락이 누르는 자리만 넓히고 줄 높이는 그대로 둔다. 긴 제목은 줄을 넘긴다. -->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';

	let { href, children }: { href: string; children: Snippet } = $props();
</script>

<Button variant="link" class="touch-target inline-block h-auto max-w-full border-0 p-0 font-normal whitespace-normal underline" {href}>{@render children()}</Button>
