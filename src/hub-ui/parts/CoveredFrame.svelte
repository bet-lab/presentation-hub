<!--
	덮개를 얹은 iframe. 넣은 문서는 보이기만 하고, 사람의 입력은 덮개가 받아 부른 쪽에 넘긴다.
	- 무대를 눌러도 초점이 iframe 안으로 들어가지 않는다. 덮개가 초점을 받으므로 허브의 단축키가 계속 듣는다.
	- 무대 위를 지나는 포인터와 끌기는 허브 문서에 남는다. 무대에서 시작한 끌기는 덮개가 포인터를 붙잡는다.
	- 무대에 떨어뜨린 파일은 어떤 문서도 바꾸지 않는다. 받는다는 커서도 보이지 않는다. 파일을 받을 화면은 바깥 요소에서 끌기를 듣고 받겠다고 답한다.
	- interactive 이면 덮개를 걷어 넣은 문서를 직접 조작한다.
	무엇을 넣었는지는 모른다. 받은 입력의 뜻은 부른 쪽이 정한다.
	크기는 부른 쪽이 class 로 틀에 준다(예: aspect-video). iframe 과 덮개는 틀의 안쪽을 채운다.
-->
<script lang="ts">
	import { cn } from '$hub-ui/cn.ts';

	let {
		src,
		title,
		label,
		interactive = false,
		frame = $bindable(null),
		frameData = {},
		class: className,
		onload,
		onkeydown,
		onkeyup,
		onblur,
		onpointerdown,
		onpointermove,
		onpointerup
	}: {
		/** 넣을 문서의 주소. null 이면 빈 무대다 */
		src: string | null;
		/** iframe 의 title. 화면 읽기 프로그램이 읽는 넣은 문서의 이름이다 */
		title: string;
		/** 덮개의 aria-label */
		label: string;
		interactive?: boolean;
		frame?: HTMLIFrameElement | null;
		/** iframe 요소에 얹을 data- 속성. 값이 undefined 인 속성은 얹지 않는다 */
		frameData?: Record<`data-${string}`, string | undefined>;
		class?: string;
		onload?: () => void;
		onkeydown?: (event: KeyboardEvent) => void;
		onkeyup?: (event: KeyboardEvent) => void;
		/** 덮개가 초점을 잃었다. 누른 채인 키를 잊을 때 쓴다 */
		onblur?: () => void;
		onpointerdown?: (event: PointerEvent) => void;
		onpointermove?: (event: PointerEvent) => void;
		onpointerup?: (event: PointerEvent) => void;
	} = $props();

	// 덮개가 있는 동안 Tab 으로도 넣은 문서에 들어가지 않는다. 덮개를 걷으면 iframe 의 기본 차례로 돌아간다
	const frameFocus = $derived(interactive ? {} : { tabindex: -1 });

	// 무대에서 시작한 끌기가 무대 밖으로 나가도 끝까지 이 문서가 받는다
	const down = (event: PointerEvent): void => {
		if (event.currentTarget instanceof HTMLElement) event.currentTarget.setPointerCapture(event.pointerId);
		onpointerdown?.(event);
	};

	// 끌기를 덮개가 맡아야 브라우저가 파일로 문서를 바꾸지 않는다
	const over = (event: DragEvent): void => {
		event.preventDefault();
		if (event.dataTransfer !== null) event.dataTransfer.dropEffect = 'none';
	};
</script>

<div class={cn('relative', className)} data-slot="covered-frame">
	<iframe
		bind:this={frame}
		{src}
		{title}
		{...frameFocus}
		{...frameData}
		class="absolute inset-0 block size-full border-0"
		data-slot="covered-frame-document"
		{onload}
	></iframe>
	{#if !interactive}
		<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions (덮개는 키를 제가 읽는 부품이라 초점을 받고 키를 듣는다. Svelte 는 application 역할을 상호작용으로 치지 않는다) -->
		<div
			role="application"
			aria-label={label}
			tabindex="0"
			class="absolute inset-0 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset"
			data-slot="covered-frame-cover"
			{onkeydown}
			{onkeyup}
			{onblur}
			onpointerdown={down}
			{onpointermove}
			{onpointerup}
			ondragenter={over}
			ondragover={over}
			ondrop={(event) => event.preventDefault()}
		></div>
	{/if}
</div>
