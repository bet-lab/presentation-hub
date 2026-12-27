<script lang="ts">
	/** 둘레의 왼쪽 위에 붙이는 번호(①). 요청 글의 번호와 같은 글자다 */
	let { label }: { label: string } = $props();
</script>

<span class="absolute -top-0.5 -left-0.5 bg-selected px-0.5 text-xs leading-none font-semibold text-background" data-mark-number>{label}</span>
