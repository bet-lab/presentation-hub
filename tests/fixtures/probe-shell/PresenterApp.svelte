<script lang="ts">
	// 구운 탐침의 발표자 보기. 발표 화면이 보낸 상태를 그대로 그리고, 명령만 보낸다. 스스로 자리를 옮기지 않는다(9.1절).
	import { connectToOpener, type Link } from '#lib/engine/presenter-link/opener.ts';
	import type { PresenterState } from '#lib/engine/presenter-link/protocol.ts';
	import { randomToken } from '#lib/engine/presenter-link/token.ts';

	let { token }: { token: string } = $props();

	// 명령에 붙이는 이 창의 id 와 일련번호
	const win = randomToken();
	let seq = 0;

	let link: Link | null = null;
	let linkState = $state<'connecting' | 'open'>('connecting');
	let current = $state.raw<PresenterState | null>(null);
	let opens = $state(0);

	// 재시작 번호가 바뀌면 앞서 받은 상태를 버리고 새 상태를 따른다. 같은 재시작 안에서는 더 오래된 상태를 버린다.
	function take(s: PresenterState): void {
		if (current && current.restart === s.restart && s.rev < current.rev) return;
		current = s;
	}

	$effect(() =>
		connectToOpener(window, token, {
			open(l, first) {
				link = l;
				opens++;
				linkState = 'open';
				take(first);
			},
			message(m) {
				if (m.t === 'state') take(m.state);
			},
			lost() {
				link = null;
				linkState = 'connecting';
			}
		})
	);

	// 연결이 열렸을 때만 보낸다. 끊긴 동안 누른 것은 버린다.
	function send(kind: 'next' | 'prev'): void {
		if (!link?.open || !current) return;
		link.send({ t: 'cmd', cmd: { win, seq: ++seq, restart: current.restart, kind } });
	}

	window.__presenter = {
		state: () => ({
			link: linkState,
			at: current?.at ?? null,
			restart: current?.restart ?? null,
			// 아직 상태를 받지 못했으면 -1
			rev: current?.rev ?? -1,
			opens
		})
	};
</script>

<main data-link={linkState}>
	{#if current}
		<p class="now">지금 {current.at + 1} / {current.total}</p>
	{:else}
		<p class="now">발표 화면을 기다리는 중</p>
	{/if}
	<div class="controls">
		<button type="button" onclick={() => send('prev')}>이전</button>
		<button type="button" onclick={() => send('next')}>다음</button>
	</div>
</main>

<style>
	main {
		padding: 24px 32px;
	}

	.now {
		margin: 0 0 16px;
		font-size: 32px;
	}

	.controls {
		display: flex;
		gap: 12px;
	}
</style>
