<script lang="ts">
	import * as Dialog from '$hub-ui/parts/dialog/index.ts';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Input } from '$hub-ui/ui/input/index.ts';
	import type { EditorPart } from './editor.client.ts';
	import type { DeckJson } from './format.wire.ts';

	let { view, actions, back }: EditorPart & { back(): void } = $props();
	let opened = $state(false);
	let name = $state('');
	let target = $state.raw<{ deck: DeckJson; ids: string[]; section?: string }>();
	const title = $derived(target?.section ? '구역 이름 바꾸기' : '구역으로 묶기');

	export function open(section?: string) {
		const { deck, chosen } = actions.current();
		target = { deck, ids: chosen, section };
		name = deck.sections?.find(({ id }) => id === section)?.name ?? '';
		opened = true;
	}

	function save() {
		const now = actions.current();
		if (!target || !name.trim() || !now.writable || now.deck !== target.deck) return;
		const { ids, section } = target;
		if (section && target.deck.sections?.find((item) => item.id === section)?.name === name.trim()) {
			opened = false;
			return;
		}
		if (actions.commit(section ? { kind: 'renameSection', id: section, name } :
			{ kind: 'groupSection', id: actions.freshId(), ids, name })) opened = false;
	}
</script>

<Dialog.Root bind:open={opened}>
	<Dialog.Content closable={false} class="sm:max-w-sm" onCloseAutoFocus={(event) => { event.preventDefault(); back(); }}>
		<Dialog.Header>
			<Dialog.Title>{title}</Dialog.Title>
			<Dialog.Description>{target?.section ? '같은 구역의 이름이 모두 바뀝니다.' : `선택한 슬라이드 ${target?.ids.length}장을 새 구역으로 묶습니다.`}</Dialog.Description>
		</Dialog.Header>
		<form class="grid gap-4" onsubmit={(event) => { event.preventDefault(); save(); }}>
			<label class="grid gap-1.5">구역 이름<Input bind:value={name} required /></label>
			{#if view.deck !== target?.deck}<p role="status">덱이 바뀌었습니다. 창을 닫고 다시 시도하세요.</p>{/if}
			<Dialog.Footer>
				<Button variant="outline" type="button" onclick={() => { opened = false; }}>취소</Button>
				<Button type="submit" disabled={!view.writable || !name.trim() || view.deck !== target?.deck}>{target?.section ? '바꾸기' : '묶기'}</Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
