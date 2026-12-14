<!-- 규칙 1: Tailwind 의 임의 값 클래스(템플릿, 스크립트의 문자열, class: 지시자) -->
<script lang="ts">
	let { on = false }: { on?: boolean } = $props();
	const tone = 'p-2 bg-[hsl(0_0%_100%)]';
</script>

<p class="text-[13px]">글</p>
<p class="bg-[#fafafa]">글</p>
<p class="text-[oklch(0.5_0.1_200)]">글</p>
<p class="hover:border-[rgb(0_0_0)]">글</p>
<p class="[color:#fff]">글</p>
<p class={['text-[length:12px]', tone]}>글</p>
<p class:bg-[#fff]={on}>글</p>
<p class="text-[calc(12px+1vw)]">글</p>
