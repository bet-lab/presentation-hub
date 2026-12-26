<!--
	화면을 여는 중임을 알리는 진행 선. 머리줄의 아래 선 위에 선다. 대부분의 이동은 0.2초 안에 끝나므로 그보다 길어질 때만 보인다.
	서버가 새 내용을 준비해야 하는 이동에서는 몇 초 동안 앞 화면이 그대로 남아, 표시가 없으면 잘못 누른 줄 안다.
	무엇이 이동을 시작했는지(링크, 메뉴, 창의 단추, 뒤로 가기)는 가리지 않는다.
-->
<script lang="ts">
	import { navigating } from '$app/state';

	const DELAY_MS = 300;

	// 다른 주소로 다시 보내는 이동은 도중에 갈 곳이 바뀐다. 그때마다 새로 세지 않는다
	const moving = $derived(navigating.to !== null);
	let slow = $state(false);

	$effect(() => {
		if (!moving) return;
		const timer = setTimeout(() => (slow = true), DELAY_MS);
		return () => {
			clearTimeout(timer);
			slow = false;
		};
	});
</script>

<p role="status" class="sr-only">{slow ? '화면을 여는 중입니다.' : ''}</p>
{#if slow}
	<div aria-hidden="true" class="line bg-border" data-testid="opening-line"><div class="bg-foreground"></div></div>
{/if}

<style>
	.line {
		position: absolute;
		inset: auto 0 -1px;
		height: 2px;
		overflow: hidden;
	}

	.line > div {
		width: 30%;
		height: 100%;
		animation: pass 1.2s ease-in-out infinite;
	}

	@keyframes pass {
		from {
			transform: translateX(-100%);
		}

		to {
			transform: translateX(334%);
		}
	}

	/* 움직임을 줄인 기기에서는 멈춘 선이 끝날 때까지 서 있다 */
	@media (prefers-reduced-motion: reduce) {
		.line > div {
			width: 100%;
			animation: none;
		}
	}
</style>
