<script lang="ts">
	// 기본 장면과 내용 리포 장면을 미리보기 내용으로 띄운다. 장면 목록(virtual:scenes)이 바뀌면 이 페이지가
	// HMR로 그것을 받아 다시 그린다. 전체를 새로 불러오지 않는다.
	import { scenes } from 'virtual:scenes';
	import SceneView from '#lib/engine/SceneView.svelte';
	import { provideMedia, type Canvas, type MediaRef } from '#lib/scene-kit/index.ts';

	const CANVAS: Canvas = { w: 1280, h: 720 };
	const WIDTH = 480;
	const ORIGIN = { builtin: '기본 장면', content: '내용 장면' } as const;

	// 서버는 매체를 /media/<sha256> 로 내보낸다(12절).
	provideMedia((ref: MediaRef) => `/media/${ref.slice('media:'.length)}`);

	// 장면이 마지막으로 알린 상태(준비됨·실패)를 칸에 적는다.
	let states = $state<Record<string, 'ready' | 'failed'>>({});
</script>

<svelte:head>
	<title>장면 목록</title>
</svelte:head>

<main>
	<h1>장면 목록</h1>
	<ul>
		{#each scenes as entry (entry.id)}
			<li data-scene-id={entry.id} data-origin={entry.origin} data-status={states[entry.id]}>
				<h2>{entry.id}</h2>
				<p class="origin">{ORIGIN[entry.origin]}</p>
				{#await entry.preview() then preview}
					<SceneView
						{entry}
						props={preview ?? {}}
						progress={0}
						time={0}
						seed={0}
						mode="edit"
						canvas={CANVAS}
						width={WIDTH}
						onready={() => (states[entry.id] = 'ready')}
						onfail={() => (states[entry.id] = 'failed')}
					/>
				{:catch error}
					<p role="alert">미리보기 내용을 읽지 못했습니다: {error instanceof Error ? error.message : String(error)}</p>
				{/await}
			</li>
		{/each}
	</ul>
</main>

<style>
	main {
		padding: 32px;
	}

	ul {
		display: grid;
		grid-template-columns: repeat(auto-fill, 480px);
		gap: 40px 32px;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	h2 {
		margin: 0;
		font-size: 18px;
	}

	.origin {
		margin: 4px 0 12px;
		font-size: 14px;
	}
</style>
