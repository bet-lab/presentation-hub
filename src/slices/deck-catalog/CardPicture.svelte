<!--
	덱 카드의 그림 자리. 16:9 무대 틀 안에 그 덱의 첫 정지 자리를 살아 있는 플레이어(카드의 문서를 띄운 iframe)로 그린다. 상태는
	다섯이고 card-picture.decide.ts 가 정한다. 이 부품은 그 값만 그린다.
	- 그리는 중: 빈 무대 틀. 그리기 전의 iframe 은 보이지 않게 자리만 차지한다.
	- 그림: iframe 이 무대 틀 안 가운데에 덱 캔버스의 비율로 가장 크게 선다(16:10 덱은 높이를 채우고 좌우에 틀의 바탕이 남는다).
	- 자리 없음(보이면 한도를 넘은 카드): 빈 무대 틀. iframe 이 없다.
	- 못 그림: 무대 틀 가운데에 아이콘과 「그리지 못했습니다」를 읽지 못한 덱의 카드와 같은 꼴로 둔다. 무대 틀의 바탕과 선은 그대로다.
	- 구간 없음: 플레이어를 띄우지 않고 무대 틀 가운데에 작은 글로 적는다.
	자리를 잃으면 iframe 을 DOM 에서 걷는다. 세대(generation)가 바뀌면 자리를 가진 iframe 을 새로 띄워 새 세대의 문서를 받는다(같은
	세대면 그대로 둔다). iframe 은 키보드·읽기 프로그램·포인터에서 빠진다(카드를 덮는 발표 링크가 받는다). 문서가
	스스로 초점을 가져가도(오류 화면이 그렇다) 허브 화면으로 돌려주어 키 입력이 그 문서로 가지 않는다(frame-focus.client.ts).
-->
<script lang="ts">
	import CircleAlertIcon from '@lucide/svelte/icons/circle-alert';
	import { watchFrame } from './card-frame.client.ts';
	import { FrameWaiting, NoFrame, PictureDrawn, PictureFailed, PictureNoSegments, PictureUnseated, type FrameOutcome } from './card-picture.model.ts';
	import { pictureName, pictureOf, stageBoxOf } from './card-picture.wire.ts';
	import { keepFocusOut } from './frame-focus.client.ts';

	let {
		title,
		src,
		canvas,
		segmentCount,
		seated,
		generation
	}: {
		/** 덱의 제목. iframe 의 이름이다 */
		title: string;
		/** 카드의 문서(캡처 모드의 플레이어 문서) 주소 */
		src: string;
		/** 덱의 캔버스 크기. 플레이어를 이 비율로 놓는다 */
		canvas: { w: number; h: number };
		/** 덱의 구간 수 */
		segmentCount: number;
		/** 플레이어를 띄울 자리를 가졌다 */
		seated: boolean;
		/** 지금 세대의 id. 바뀌면 iframe 을 새로 띄운다 */
		generation: string | null;
	} = $props();

	/** 띄운 iframe 의 문서를 기다린 끝. iframe 을 걷으면 처음으로 돌아간다 */
	let outcome = $state<FrameOutcome>(new FrameWaiting());

	const picture = $derived(pictureOf(segmentCount, seated ? outcome : new NoFrame()));
	const framed = $derived(!(picture instanceof PictureUnseated || picture instanceof PictureNoSegments));
	/** 무대 틀 안에서 플레이어가 차지하는 몫 */
	const box = $derived(stageBoxOf(canvas));
	const share = (part: number): string => `${part * 100}%`;

	/** iframe 이 붙어 있는 동안 그 문서가 그렸는지 보고, 초점이 머물지 않게 한다. 걷히면 기다리던 결과를 버린다 */
	const watch = (frame: HTMLIFrameElement): (() => void) => {
		const stopWatching = watchFrame(frame, (next) => {
			outcome = next;
		});
		const stopGuarding = keepFocusOut(frame, (run) => queueMicrotask(run));
		return () => {
			stopWatching();
			stopGuarding();
			outcome = new FrameWaiting();
		};
	};

	const NOTE = 'absolute inset-0 flex items-center justify-center px-pane text-center text-2xs';
</script>

<div class="relative aspect-video w-full overflow-hidden bg-canvas ring-1 ring-stage-line" data-picture={pictureName(picture)}>
	{#if framed}
		<div class="pointer-events-none absolute inset-0 flex items-center justify-center">
			{#key generation}
				<iframe
					{src}
					{title}
					tabindex="-1"
					aria-hidden="true"
					class={['block shrink-0 border-0', !(picture instanceof PictureDrawn) && 'invisible']}
					style:width={share(box.width)}
					style:height={share(box.height)}
					{@attach watch}
				></iframe>
			{/key}
		</div>
	{/if}
	{#if picture instanceof PictureFailed}
		<div class="absolute inset-0 flex flex-col items-center justify-center gap-1.5 px-pane text-center text-destructive">
			<CircleAlertIcon class="size-4" aria-hidden="true" />
			<p class="font-medium">그리지 못했습니다</p>
		</div>
	{:else if picture instanceof PictureNoSegments}
		<p class={[NOTE, 'text-muted-foreground']}>구간이 없습니다</p>
	{/if}
</div>
