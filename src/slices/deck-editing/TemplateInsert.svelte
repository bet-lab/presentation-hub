<!-- 견본에서 고른 템플릿을 지금 덱의 넣을 자리에 그린다. 확정하기 전에는 편집 이력과 저장에 손대지 않는다. -->
<script lang="ts">
	import { untrack } from 'svelte';
	import * as Dialog from '$hub-ui/parts/dialog/index.ts';
	import NativeSelect from '$hub-ui/parts/NativeSelect.svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import ConflictPreview from './ConflictPreview.svelte';
	import { ratioName } from './deck-ratio.client.ts';
	import { applyEdit } from './edit.client.ts';
	import type { EditorSession } from './editor-session.client.ts';
	import type { EditorPart, EditorProps } from './editor.client.ts';
	import type { DeckSaveState } from './save.client.ts';
	import { templatesIn } from './scene-choice.client.ts';
	import { notNow, spotIn } from './segment-import.client.ts';
	import { commitScene, sceneInsertion } from './segment-list.client.ts';
	import { placesIn } from './segment-send.client.ts';
	import { listedThemes, loadThemes, themeLanguages } from './theme-languages.svelte.ts';

	let { view, actions, save, files, template, toSlide }: EditorPart & {
		save: DeckSaveState;
		files: EditorSession['unsaved'];
		template: NonNullable<EditorProps['template']>;
		toSlide(): void;
	} = $props();
	let place = $state('last');
	let drawn = $state('');
	let done = false;
	const rules = themeLanguages();
	const { deck, generation, previews, writable, workspace } = $derived(view);
	$effect(() => loadThemes(workspace));
	const theme = $derived(listedThemes(workspace).find(({ id }) => id === deck.theme));
	const warning = $derived(theme && rules?.warning(deck.language, theme));
	const language = $derived(rules?.choices.find(({ id }) => id === deck.language)?.name ?? '미확인');
	const scene = $derived(templatesIn({ generation, previews }).find(({ id }) => id === template.scene));
	const places = $derived(placesIn({ deck, generation }));
	const spot = $derived(spotIn(places, place, deck));
	const problem = $derived(notNow(view, save) || (!scene ? '견본에서 추가할 수 없는 템플릿입니다.' :
		!spot ? '고른 슬라이드가 삭제되었습니다. 넣을 위치를 다시 고르세요.' : ''));
	const preview = $derived.by(() => {
		if (problem || !scene || !spot || !writable) return null;
		const index = spot.value === 'last' ? deck.segments.length : places.indexOf(spot);
		const op = untrack(() => sceneInsertion({ view, actions }, scene.id, index));
		if (!op) return null;
		const result = applyEdit(deck, op, generation.sceneMetas);
		return result.ok ? { op, deck: result.deck, segment: result.deck.segments[index] } : null;
	});

	function cancel() {
		if (done) return;
		done = true;
		if (template.back) return template.back();
		template.taken();
		toSlide();
	}

	function confirm() {
		if (done || !preview || drawn !== preview.op.id) return;
		const now = actions.current();
		if (!now.writable || now.deck !== deck || now.generation !== generation) return;
		const { op } = preview;
		if (commitScene(actions, op)) {
			done = true;
			template.taken();
		}
	}
</script>

<Dialog.Root open onOpenChange={(open) => { if (!open) cancel(); }}>
	<Dialog.Content closable={false} onCloseAutoFocus={(event) => event.preventDefault()} class="max-h-[90dvh] grid-cols-1 overflow-y-auto sm:max-w-xl">
		<Dialog.Header>
			<Dialog.Title>슬라이드 추가</Dialog.Title>
			<Dialog.Description class="wrap-anywhere">{deck.title || deck.id} · {theme?.name ?? deck.theme} · {language} · {ratioName(deck.canvas)}</Dialog.Description>
		</Dialog.Header>
		{#if scene && !problem}
			<p>‘{scene.name}’ 템플릿의 기본 내용으로 추가합니다. 견본의 글과 숫자는 가져오지 않습니다.</p>
			{#if warning}<p role="status" class="text-warning">{warning}</p>{/if}
			{#if preview}
				{#key preview.op.id}
					<ConflictPreview {generation} {files} deck={preview.deck} segment={preview.segment} title="추가할 슬라이드" ondraw={(id) => drawn = id} />
				{/key}
			{:else}
				<p role="alert">이 덱에 템플릿을 넣을 수 없습니다.</p>
			{/if}
		{:else}
			<p role="alert">{problem}</p>
		{/if}
		{#if scene && writable}
			<label class="grid min-w-0 gap-1.5 font-medium">넣을 위치
				<NativeSelect aria-label="넣을 위치" class="w-full bg-background" value={spot?.value ?? ''} onchange={(e) => place = e.currentTarget.value}>
					{#if !spot}<option value="">위치 선택</option>{/if}
					{#each places as item (item.value)}<option value={item.value}>{item.label}</option>{/each}
				</NativeSelect>
			</label>
		{/if}
		<Dialog.Footer>
			<Button variant="outline" onclick={cancel}>취소</Button>
			{#if preview}<Button disabled={drawn !== preview.op.id} onclick={confirm}>슬라이드 추가</Button>{/if}
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
