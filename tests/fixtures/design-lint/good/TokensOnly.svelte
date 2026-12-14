<!-- 토큰과 토큰에서 나온 유틸리티만 쓴 화면 -->
<script lang="ts">
	let { on = false }: { on?: boolean } = $props();
	const tone = on ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground';
</script>

<section class="bg-background text-foreground text-sm p-4">
	<h2 class="text-base font-semibold">제목</h2>
	<p class={['text-xs', tone]} style:width="12px" style="padding: 8px">글</p>
	<p class="text-(--muted-foreground) bg-[url(#grain)] w-[13px]" style:color="var(--foreground)">글</p>
	<a href="#top" class="hover:bg-accent">처음으로</a>
</section>

<style>
	section {
		color: var(--foreground);
		background: url(#grain);
		padding: 8px;
		font-size: var(--text-sm);
		font-family: var(--font-sans);
		line-height: 1.5;
	}
</style>
