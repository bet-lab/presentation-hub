<!-- 링크·단추 밖의 A → B, 까닭을 적은 화살표만 있는 조작부, 펼침 표시 -->
<script lang="ts">
	import { ArrowRight, ChevronDown, ChevronLeft } from '@lucide/svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as DropdownMenu from '$hub-ui/ui/dropdown-menu/index.ts';
</script>

<p>원고 → 장면 → 덱 차례로 옮긴다</p>
<!-- design-lint: arrow-only — 덱의 이전 쪽으로 넘기는 조작부 -->
<button type="button" aria-label="이전 쪽"><ChevronLeft /></button>
<Button aria-label="다음 쪽"><ArrowRight /></Button> <!-- design-lint: arrow-only — 덱의 다음 쪽으로 넘기는 조작부 -->
<DropdownMenu.Trigger>보기 <ChevronDown /></DropdownMenu.Trigger>
<a href="/docs">문서</a>
