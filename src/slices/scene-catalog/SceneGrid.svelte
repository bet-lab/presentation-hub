<!-- 그림과 선택 단추를 따로 유지한다. 한 카드의 빌드 실패나 그림 교체가 이웃 카드의 그림·초점에 닿지 않는다. -->
<script lang="ts">
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';
	import LayoutGridIcon from '@lucide/svelte/icons/layout-grid';
	import { IsMobile } from '$hub-ui/hooks/is-mobile.svelte.ts';
	import type { ScreenErrorJson, ScreenSceneJson } from './catalog.wire.ts';
	import { createPictureQueue } from './scene-pictures.client.ts';
	import { sceneFamilies } from './compare.client.ts';
	import BuildErrors from './BuildErrors.svelte';
	import ScenePicture from './ScenePicture.svelte';

	let { scenes, current, errors, choose, thumbnailUrl, interactive, picturesEnabled }: {
		scenes: ScreenSceneJson[];
		current: ScreenSceneJson;
		errors: ScreenErrorJson[];
		choose: (id: string) => void;
		thumbnailUrl: (id: string) => string;
		interactive: boolean;
		picturesEnabled: boolean;
	} = $props();

	const id = $props.id();
	const watchPicture = createPictureQueue();
	const mobile = new IsMobile();
	let expanded = $derived(!mobile.current);
	const groups = $derived(sceneFamilies(scenes));
	const count = $derived(errors.filter((error) => scenes.some((scene) => scene.id === error.scene)).length);

	/** 클릭한 단추를 유지한다. 모바일에서도 선택과 접기를 따로 한다. */
	function pick(event: MouseEvent, id: string) {
		if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus({ preventScroll: true });
		choose(id);
	}
</script>

<button
	type="button" aria-expanded={expanded} aria-controls={id} disabled={!interactive}
	class="flex min-h-9 w-full items-center gap-field bg-muted px-pane text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset md:px-page"
	onclick={() => (expanded = !expanded)}
>
	<LayoutGridIcon aria-hidden="true" class="size-3.5 shrink-0" />
	<strong class="shrink-0 font-semibold">장면 목록</strong>
	<span class="truncate text-muted-foreground">{current.name}</span>
	{#if count}<span class="shrink-0 text-2xs text-destructive">빌드 오류 {count}건</span>{/if}
	<ChevronDownIcon class={['ml-auto size-4 shrink-0', expanded && 'rotate-180']} aria-hidden="true" />
</button>

<ul
	{id} hidden={!expanded}
	class="grid max-h-72 grid-cols-3 items-start gap-1.5 overflow-y-auto border-t px-pane py-2 sm:grid-cols-4 md:grid-cols-[repeat(auto-fill,minmax(calc(var(--spacing)*30),1fr))] md:gap-field md:px-page"
>
	{#each groups as [key, family] (key)}
		{@const singleError = family.length === 1 && errors.some((error) => error.scene === family[0]?.id)}
		<li
			data-family={key}
			class={['grid min-w-0 overflow-hidden rounded-md border bg-background gap-px',
				singleError || family.length > 2 ? 'col-span-3 grid-cols-3' : family.length === 2 && 'col-span-2 grid-cols-2']}
		>
			{#each family as scene (scene.id)}
				{@const src = thumbnailUrl(scene.id)}
				{@const failures = errors.filter((error) => error.scene === scene.id)}
				{@const variant = scene.variantOf !== null}
				{@const descriptionId = `${id}-picture-${scene.id}`}
				{@const diagnostic = failures.length ? `${id}-error-${scene.id}` : undefined}
				<div class="contents">
					<button
						type="button"
						data-testid="scene-item" data-scene-id={scene.id}
						disabled={!interactive}
						aria-pressed={scene.id === current.id}
						aria-describedby={diagnostic ? `${descriptionId} ${diagnostic}` : descriptionId}
						class="grid w-full min-w-0 grid-cols-1 content-start gap-0.5 bg-background px-1.5 py-1 text-left ring-1 ring-border outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-pressed:bg-accent aria-pressed:font-semibold aria-pressed:text-accent-foreground"
						onclick={(event) => pick(event, scene.id)}
					>
						{#key src}
							<ScenePicture src={picturesEnabled ? src : undefined} {descriptionId} {watchPicture} />
						{/key}
						<span class="truncate font-medium" title={scene.name}>{scene.name}</span>
						<code class="truncate font-mono text-3xs text-muted-foreground" title={scene.id} data-scene-key>{scene.id}</code>
						{#if failures.length}
							<span class="text-3xs text-destructive">빌드 오류</span>
						{:else if scene.previewError}
							<span class="text-3xs text-destructive">{variant ? '단독 미리보기 오류' : '미리보기 오류'}</span>
						{:else if scene.comparison?.ok === false}
							<span class="text-3xs text-warning">비교 불가</span>
						{:else if variant || family.length > 1}
							<span class="text-3xs text-muted-foreground">{variant ? '변형' : '원본'}</span>
						{/if}
					</button>
					{#if failures.length}
						<!-- 짧은 상태는 카드에 둔다. 긴 경로와 소스 줄은 단독 카드 옆 또는 묶음 아랫줄에서 읽는다. -->
						<div id={diagnostic} class={['order-last min-w-0', singleError ? 'col-span-2' : 'col-span-full']}>
							<BuildErrors errors={failures} compact />
						</div>
					{/if}
				</div>
			{/each}
		</li>
	{/each}
</ul>
