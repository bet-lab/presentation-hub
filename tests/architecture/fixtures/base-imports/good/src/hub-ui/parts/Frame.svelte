<script lang="ts">
	import type { Snippet } from 'svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { cn } from '../cn.ts';

	let { children }: { children: Snippet } = $props();
</script>

<div class={cn('frame')}><Button />{@render children()}</div>
