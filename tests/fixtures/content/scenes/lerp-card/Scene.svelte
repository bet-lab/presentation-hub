<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';
	// 내용 폴더의 의존성에서 풀리는 맨 이름 import. 허브는 이 패키지에 의존하지 않는다
	import { interpolateRgb } from 'd3-interpolate';

	let { props, progress, canvas }: SceneInput = $props();

	const title = $derived(typeof props.title === 'string' ? props.title : '');
	const background = $derived(interpolateRgb('#f4efe6', '#1d3557')(progress));
</script>

<!-- 논리 캔버스 px 로 그린다. 배경색은 진행도의 함수다 -->
<article class="card" style:width="{canvas.width}px" style:height="{canvas.height}px" style:background>
	<h2>{title}</h2>
</article>

<style>
	.card {
		box-sizing: border-box;
		padding: 64px;
	}

	h2 {
		margin: 0;
		font-size: 56px;
	}
</style>
