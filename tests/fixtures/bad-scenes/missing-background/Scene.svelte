<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';

	let { canvas }: SceneInput = $props();
</script>

<!-- 매체 폴더에 없는 매체를 CSS 배경으로 부른다(장면 파일 밖의 주소라 <style> 이 아니라 style 속성에 둔다). 미리보기
     (preview.json)에는 그 매체가 없어 그리기 전의 매체 확인을 지나고, 그린 문서가 그 주소를 받지 못한다(404).
     그려 보는 검사가 render-failed 로 잡는다 -->
<article class="board" style:width="{canvas.width}px" style:height="{canvas.height}px">
	<div class="backdrop" style="background-image: url('/media/ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff')"></div>
</article>

<style>
	.board {
		position: relative;
		box-sizing: border-box;
		background: #f4efe6;
	}

	.backdrop {
		position: absolute;
		left: 64px;
		top: 64px;
		width: 320px;
		height: 180px;
		background-size: cover;
	}
</style>
