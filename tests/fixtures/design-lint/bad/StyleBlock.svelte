<!-- 규칙 1·2·3·5 가 .svelte 의 <style> 과 정적 style 속성에서 걸린다(stylelint) -->
<p class="note" style="color: #fff; --scene-x: 1">글</p>
<a class="more" href="/a">더 보기</a>

<style>
	.note {
		color: oklch(0.5 0.1 200);
		font-size: 14px;
		border-radius: 6px;
		border-left: 3px solid var(--primary);
		--scene-pad: 4px;
	}
	.more::after {
		content: '→';
	}
</style>
