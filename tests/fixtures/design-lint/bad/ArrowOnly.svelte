<!-- 규칙 3: 글 없이 화살표만 있는 조작부는 까닭을 적은 주석이 있어야 한다 -->
<script lang="ts">
	import { ChevronLeft, ChevronRight } from '@lucide/svelte';
</script>

<button type="button" aria-label="다음 쪽"><ChevronRight /></button>
<!-- design-lint: arrow-only — -->
<button type="button" aria-label="이전 쪽"><ChevronLeft /></button>
<!-- design-lint: arrow-only -->
<button type="button" aria-label="다음 쪽">→</button>
<!-- design-lint: arrow-only — 쪽 넘김 -->
<button type="button">다음 <ChevronRight /></button>
<!-- design-lint: arrow-only — 쪽 넘김 -->

<button type="button" aria-label="이전 쪽">←</button>
