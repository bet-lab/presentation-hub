<!--
	편집기의 캔버스. 발표 화면을 같은 출처 iframe 으로 넣고, 캡처 창구(window.__deck)로 고른 정지 자리에 세운다.
	넣은 문서는 보이기만 한다(inert, 초점과 포인터를 받지 않는다). 그 자리에 닿기 전과 세우지 못했을 때는 같은 자리의 그림이 보인다.
	무대는 덱의 캔버스 비율을 지키고, 남는 자리는 캔버스 바탕(--canvas)이다. 무대의 모습은 허브의 밝게·어둡게와 무관하다.
	캔버스 바탕은 본문 판에서 한 단 물러난 둥근 면이고, 무대는 그 위에 작은 반지름과 낮은 그림자로 선다.
-->
<script lang="ts">
	import { cn } from '$hub-ui/cn.ts';
	import { thumbOf } from './deck-list.ts';

	let {
		deck,
		stop,
		live,
		class: className
	}: {
		deck: { id: string; title: string; canvas: { w: number; h: number } };
		/** 세울 정지 자리(0부터) */
		stop: number;
		/** 발표 화면을 띄울지. 배치가 정해지기 전에는 띄우지 않아 그 문서를 한 번 버리는 일이 없다 */
		live: boolean;
		class?: string;
	} = $props();

	type DeckWindow = { stops(): number; seek(at: number): Promise<void>; ready(): Promise<void> };

	const isDeckWindow = (value: unknown): value is DeckWindow =>
		typeof value === 'object' && value !== null && 'stops' in value && 'seek' in value && 'ready' in value;

	const deckWindowOf = (frame: HTMLIFrameElement): DeckWindow | null => {
		const win: unknown = frame.contentWindow;
		const found = typeof win === 'object' && win !== null && '__deck' in win ? win.__deck : null;
		return isDeckWindow(found) ? found : null;
	};

	let frame = $state<HTMLIFrameElement | null>(null);
	/** 넣은 문서가 지금 세워 둔 정지 자리. 아직 세우지 못했으면 null 이다 */
	let standing = $state<number | null>(null);

	const WAIT_MS = 50;
	const WAIT_TRIES = 300;

	$effect(() => {
		const target = stop;
		const element = frame;
		if (element === null) return;
		let stale = false;
		const stand = async (): Promise<void> => {
			for (let tries = 0; tries < WAIT_TRIES && !stale; tries += 1) {
				const deckWindow = deckWindowOf(element);
				if (deckWindow !== null && deckWindow.stops() > target) {
					try {
						await deckWindow.seek(target);
						await deckWindow.ready();
						if (!stale) standing = target;
					} catch {
						// 세우지 못한 자리는 그림으로 남는다
					}
					return;
				}
				await new Promise((resolve) => setTimeout(resolve, WAIT_MS));
			}
		};
		void stand();
		return () => {
			stale = true;
		};
	});
</script>

<div class={cn('min-h-0 min-w-0 rounded-xl bg-canvas p-5', className)}>
	<div class="flex size-full items-center justify-center" style:container-type="size">
		<div
			role="img"
			aria-label="정지 자리 {stop + 1}"
			data-standing={standing === stop ? stop + 1 : undefined}
			class="relative overflow-hidden rounded-md bg-canvas shadow-md ring-1 ring-foreground/5 dark:ring-foreground/10"
			style:aspect-ratio="{deck.canvas.w} / {deck.canvas.h}"
			style:width="min(100cqw, 100cqh * {deck.canvas.w} / {deck.canvas.h})"
		>
			<img src={thumbOf(deck.id, stop)} alt="" class="absolute inset-0 size-full object-cover" />
			{#if live}
				<iframe
					bind:this={frame}
					src="/decks/{deck.id}/present"
					title={deck.title}
					inert
					tabindex="-1"
					class={cn('pointer-events-none absolute inset-0 size-full border-0', standing !== stop && 'opacity-0')}
				></iframe>
			{/if}
		</div>
	</div>
</div>
