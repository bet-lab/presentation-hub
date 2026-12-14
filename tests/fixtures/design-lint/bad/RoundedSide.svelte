<!-- 규칙 2: 한 요소의 둥근 모서리와 한쪽 강조선(클래스, style 속성, style: 지시자) -->
<script lang="ts">
	let { on = false }: { on?: boolean } = $props();
</script>

<div class="rounded-md border-l-4">글</div>
<div class="rounded-lg border-s-2">글</div>
<div class={['rounded-md', on && 'border-r-2']}>글</div>
<div class="md:rounded border-e">글</div>
<div class="rounded-md" style="border-left: 3px solid var(--primary)">글</div>
<div class="rounded-md shadow-[inset_3px_0_0_var(--primary)]">글</div>
<div style:border-radius="4px" class="border-l-2">글</div>
<div class:rounded-md={on} class="border-l-2">글</div>
