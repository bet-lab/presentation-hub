<!-- 견본을 적은 말과 화면 비율. 내용 덱에는 저마다 정해져 있어 견본을 볼 때만 놓는다. -->
<script lang="ts">
	import NativeSelect from '$hub-ui/parts/NativeSelect.svelte';
	import { languageName, SPECIMEN_LANGUAGES } from './specimen-layouts.values.ts';

	let { lang, height, update }: {
		/** 비어 있으면 테마마다 제 언어로 보인다 */
		lang: string;
		height: 720 | 800;
		update: (patch: Record<string, string | null>) => void;
	} = $props();
</script>

<div class="flex flex-wrap items-center gap-x-3 gap-y-2" role="group" aria-label="견본 보기">
	<label>견본 언어
		<NativeSelect aria-label="견본 언어" class="w-30" value={lang} onchange={(e) => update({ lang: e.currentTarget.value })}>
			<option value="">테마에 맞춤</option>
			{#each SPECIMEN_LANGUAGES as language (language)}<option value={language}>{languageName(language)}</option>{/each}
		</NativeSelect>
	</label>
	<label>비율
		<NativeSelect aria-label="견본 비율" class="w-20" value={String(height)} onchange={(e) => update({ height: e.currentTarget.value === '800' ? '800' : null })}>
			<option value="720">16:9</option>
			<option value="800">16:10</option>
		</NativeSelect>
	</label>
</div>

<style>
	label { display: flex; align-items: center; gap: 0.5rem; font-weight: 500; }
</style>
