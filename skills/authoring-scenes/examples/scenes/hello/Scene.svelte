<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';

	let { props, progress, canvas }: SceneInput = $props();

	// props 는 꼴을 확인하고 읽는다. 값이 없으면 빈 글로 그린다
	const title = $derived(typeof props.title === 'string' ? props.title : '');
	const note = $derived(typeof props.note === 'string' ? props.note : '');

	// 이야기 움직임은 진행도의 함수다. 앞 절반에 제목이, 뒤 절반에 부제가 나온다
	const clamp = (value: number): number => Math.min(1, Math.max(0, value));
	const titleIn = $derived(clamp(progress * 2));
	const noteIn = $derived(clamp(progress * 2 - 1));
</script>

<!-- 논리 캔버스 px 로 그린다. 실제 화면 배율은 무대가 맞춘다 -->
<section class="hello" style:width="{canvas.width}px" style:height="{canvas.height}px">
	<h1 style:opacity={titleIn} style:transform="translateY({(1 - titleIn) * 24}px)">{title}</h1>
	<p style:opacity={noteIn}>{note}</p>
</section>

<style>
	.hello {
		box-sizing: border-box;
		display: grid;
		align-content: center;
		gap: 24px;
		padding: 96px;
	}

	h1 {
		margin: 0;
		font-size: 80px;
		line-height: 1.1;
	}

	p {
		margin: 0;
		font-size: 32px;
	}
</style>
