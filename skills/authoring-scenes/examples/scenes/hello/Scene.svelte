<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';

	let { props, progress, canvas }: SceneInput = $props();

	// props 는 꼴을 확인하고 읽는다. 값이 없으면 빈 글로 그린다
	const title = $derived(typeof props.title === 'string' ? props.title : '');
	const note = $derived(typeof props.note === 'string' ? props.note : '');

	// 이야기 움직임은 진행도의 함수다. 처음(진행도 0)부터 제목이 보이고, 진행도를 따라 제목이 자리를 잡으며 부제가 나온다.
	// 장면 화면(/scenes/)과 썸네일은 진행도 0 으로 그리므로 처음 화면에도 보일 것을 둔다
	const clamp = (value: number): number => Math.min(1, Math.max(0, value));
	const settle = $derived(clamp(progress * 2));
	const noteIn = $derived(clamp(progress * 2 - 1));
</script>

<!-- 논리 캔버스 px 로 그린다. 실제 화면 배율은 무대가 맞춘다 -->
<section class="hello" style:width="{canvas.width}px" style:height="{canvas.height}px">
	<h1 style:transform="translateY({(1 - settle) * 24}px)">{title}</h1>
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
