<!--
	슬라이드 옮기기를 맡는다. 목록과 전체 보기가 함께 쓴다. 이어진 슬라이드의 일부만 옮겨 연결이 끊기면 옮기기 전에 묻고, 아니면 바로 옮긴다.
	묻는 동안 덱의 차례나 연결이 바뀌면 적어 둔 번호가 틀리므로 옮기지 않고 알린다.
-->
<script lang="ts">
	import * as Dialog from '$hub-ui/parts/dialog/index.ts';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import type { EditorActions, EditorView } from './editor.client.ts';
	import { dropInGap, type MoveLift, type MoveRequest } from './segment-list.client.ts';
	import { linkedMove } from './segment-order.client.ts';
	import { numbers } from './take-removal.client.ts';

	let { actions }: { actions: EditorActions } = $props();
	let shown = $state(false);
	type Move = { lift: MoveLift; gap: number };
	/**
	 * together는 끊기는 것이 없게 함께 옮기는 것. 그렇게 옮길 자리가 없으면 null이다.
	 * order는 물을 때의 차례다. 글은 끊기는 묶음들, 그 가운데 고른 것, 함께 움직일 것의 번호다
	 */
	type Asked = { request: MoveRequest; order: string; alone: Move; together: Move | null; groups: string[]; picked: string; range: string };
	let asked = $state.raw<Asked | null>(null);

	const orderOf = ({ deck }: EditorView) => JSON.stringify(deck.segments.map(({ id }) => id));
	const planOf = ({ deck, generation }: EditorView, ids: readonly string[], gapOf: MoveRequest['gapOf']) =>
		linkedMove(deck, generation.sceneMetas.scenes, ids, gapOf);

	export function move(request: MoveRequest) {
		const view = actions.current();
		const { lift, gapOf, done } = request;
		const gap = gapOf(lift.ids);
		if (gap === null) return done(null);
		const plan = view.writable && lift.revision === view.revision ? planOf(view, lift.ids, gapOf) : null;
		if (!plan) return done(dropInGap({ view, actions }, lift, gap) ? lift.ids : null);
		const { groups, wide } = plan;
		const numbered = (ids: readonly string[]) => numbers(view.deck.segments.flatMap(({ id }, index) => ids.includes(id) ? [index + 1] : []));
		asked = {
			request, order: orderOf(view), alone: { lift, gap }, together: wide && { lift: { ...lift, ids: wide.ids }, gap: wide.gap },
			groups: groups.map(numbered), picked: numbered(groups.flat().filter((id) => lift.ids.includes(id))), range: numbered(wide?.ids ?? [])
		};
		shown = true;
	}

	/** 물을 때와 차례가 같고, 옮기면 끊긴다고 적은 묶음도 같다 */
	function stands(view: EditorView, { order, alone, groups }: Asked, wanted: Move) {
		if (orderOf(view) !== order) return false;
		const now = planOf(view, wanted.lift.ids, () => wanted.gap)?.groups.length ?? 0;
		return now === (wanted === alone ? groups.length : 0);
	}

	function answer(wanted: Move | null) {
		if (!shown || !asked) return;
		shown = false;
		const { done } = asked.request;
		const view = actions.current();
		const moved = wanted !== null && stands(view, asked, wanted) && dropInGap({ view, actions }, wanted.lift, wanted.gap);
		if (wanted && !moved) actions.notify('그사이 덱이 바뀌어 슬라이드를 옮기지 않았습니다. 다시 옮기세요.');
		done(moved ? wanted.lift.ids : null);
	}
</script>

<Dialog.Root bind:open={() => shown, (open) => { if (!open) answer(null); }}>
	<Dialog.Content closable={false} class="sm:max-w-md" data-linked-move onCloseAutoFocus={(event) => { event.preventDefault(); asked?.request.back(); }}>
		<Dialog.Header>
			<Dialog.Title>이어진 슬라이드의 연결이 끊깁니다</Dialog.Title>
			<Dialog.Description>
				{#if asked}{asked.groups.join('과 ')}은 {asked.groups.length > 1 ? '각각 ' : ''}한 장면을 이어서 보여 주는 슬라이드입니다. {asked.together && asked.picked ? `이 가운데 ${asked.picked}만 옮기면` : '이 자리로 옮기면 차례가 바뀌어'} 앞뒤 화면이 이어지지 않습니다.{asked.together ? ` 함께 옮기면 ${asked.range}이 모두 움직입니다.` : ''}{/if}
			</Dialog.Description>
		</Dialog.Header>
		<Dialog.Footer>
			<Button variant="outline" onclick={() => answer(null)}>취소</Button>
			<Button variant="outline" onclick={() => answer(asked?.alone ?? null)}>{asked?.together ? '고른 것만 옮기기' : '그대로 옮기기'}</Button>
			{#if asked?.together}{@const { together } = asked}<Button onclick={() => answer(together)}>함께 옮기기</Button>{/if}
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
