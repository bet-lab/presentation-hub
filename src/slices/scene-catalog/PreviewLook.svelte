<!-- 미리보기를 그릴 테마와 화면비를 고른다. 고른 값은 주소에 있어 새로 고치거나 링크로 열어도 그대로다. -->
<script lang="ts">
	import NativeSelect from '$hub-ui/parts/NativeSelect.svelte';
	import ToggleButton from '$hub-ui/parts/ToggleButton.svelte';
	import type { SceneView, ScreenThemesJson } from './catalog.wire.ts';
	import { RATIO_VIEW, RATIOS, THEME_VIEW, type Ratio } from './preview-look.values.ts';
	import { themeChoices } from './preview-look.wire.ts';

	let { themes, theme, ratio, usual, view, names }: {
		/** 이 세대에 실린 테마 */
		themes: ScreenThemesJson;
		theme: string;
		ratio: Ratio;
		/** 고르지 않았을 때의 모습. 같은 값을 고르면 주소에서 빼서, 덱을 바꾸면 다시 따라간다 */
		usual: { theme: string; ratio: Ratio };
		view: SceneView;
		/** 테마의 이름을 읽을 주소 */
		names: string;
	} = $props();
	let listed = $state.raw<unknown>();
	const choices = $derived(themeChoices(themes, listed));

	// 이름을 읽지 못해도 id 로 고를 수 있으므로 알리지 않는다. 테마가 바뀐 세대가 오면 다시 읽는다.
	$effect(() => {
		void themes;
		const controller = new AbortController();
		fetch(names, { signal: controller.signal }).then(async (response) => {
			if (response.ok) listed = await response.json();
		}).catch(() => {});
		return () => controller.abort();
	});
</script>

<div class="flex flex-wrap items-center gap-field" data-testid="preview-look">
	<label class="flex items-center gap-field font-semibold">테마
		<NativeSelect class="w-40" aria-label="미리보기 테마" value={theme}
			onchange={({ currentTarget: { value } }) => void view.set(THEME_VIEW, value === usual.theme ? null : value, { shallow: true })}>
			{#each choices as choice (choice.id)}
				<!-- Chrome 은 있던 option 의 글자만 바뀌면 칸 폭을 다시 재지 않는다. 이름이 오면 새로 만든다. -->
				{#key choice.name}<option value={choice.id}>{choice.name}</option>{/key}
			{/each}
		</NativeSelect>
	</label>
	<div role="group" aria-label="화면비" class="flex gap-1">
		{#each RATIOS as choice (choice)}
			<ToggleButton pressed={ratio === choice} class="tabular-nums"
				onclick={() => void view.set(RATIO_VIEW, choice === usual.ratio ? null : choice, { shallow: true })}>{choice}</ToggleButton>
		{/each}
	</div>
</div>
