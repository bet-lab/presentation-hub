<script lang="ts">
	let { id, src, name, ratio, index, current, show, check }: {
		id: string; src: string; name: string; ratio: string; index: number; current: boolean;
		show: () => void; check: () => void;
	} = $props();
	let failed = $state(false);
	let attempt = $state(0);
</script>

<button type="button" {id} class="relative min-w-0 bg-canvas ring-1 ring-stage-line" data-stop={index}
	aria-label={name + (failed ? ' 다시 시도' : ' 크게 보기')} style:aspect-ratio={ratio}
	aria-current={current ? 'true' : undefined}
	onclick={() => {
		if (!failed) return show();
		failed = false;
		attempt++;
	}}>
	{#key attempt}
		{#if failed}
			<span class="text-xs text-foreground">그리지 못했습니다.<br /><span class="underline">다시 시도</span></span>
		{:else}
			<img class="absolute inset-0 size-full" loading="lazy" {src} alt="" onerror={() => { failed = true; check(); }} />
		{/if}
	{/key}
</button>

<style>
	button { cursor: pointer; }
	button:hover, button[aria-current] { outline: 2px solid var(--selected); outline-offset: 2px; }
	button:focus-visible { outline: 3px solid var(--ring); outline-offset: 2px; }
</style>
