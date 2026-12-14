<!-- 규칙 3: 링크·단추 글 옆의 화살표·셰브런 아이콘 -->
<script lang="ts">
	import { ArrowRight, ArrowUpRight, ChevronRightIcon, MoveRight } from '@lucide/svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as DropdownMenu from '$hub-ui/ui/dropdown-menu/index.ts';

	let { label }: { label: string } = $props();
</script>

<a href="/a">문서 <ArrowRight /></a>
<Button>다음 <ChevronRightIcon class="size-4" /></Button>
<DropdownMenu.Item>열기 <MoveRight /></DropdownMenu.Item>
<button type="button">바깥 <span><ArrowUpRight /></span></button>
<a href="/b">{label} <ChevronRightIcon /></a>
