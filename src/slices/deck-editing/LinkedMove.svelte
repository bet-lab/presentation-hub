<!--
	슬라이드 옮기기를 맡는다. 목록과 전체 보기가 함께 쓴다. 이어진 슬라이드의 일부만 옮겨 연결이 끊기면 옮기기 전에 묻고, 아니면 바로 옮긴다.
	묻는 동안 덱의 차례나 연결, 함께 옮길 범위가 바뀌면 적어 둔 번호가 틀리므로 옮기지 않고 알린다.
-->
<script lang="ts">
	import * as Dialog from '$hub-ui/parts/dialog/index.ts';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import type { EditorActions, EditorView } from './editor.client.ts';
	import { dropInGap, type MoveLift, type MoveRequest } from './segment-list.client.ts';
	import { linkedMove, moveText, unchangedDrop, type LinkedMovePlan } from './segment-order.client.ts';
	import { numbers } from './take-removal.client.ts';

	let { actions }: { actions: EditorActions } = $props();
	let shown = $state(false);
	type Move = { lift: MoveLift; gap: number };
	/**
	 * alone은 고른 것만, together는 끊기는 것이 없게 함께 옮기는 것이다. 그렇게 옮길 자리가 없으면 together는 null이다.
	 * 글은 끊기는 묶음들, 그 가운데 고른 것, 함께 움직일 것의 번호다
	 */
	type Asked = { request: MoveRequest; plan: LinkedMovePlan; alone: Move; together: Move | null; groups: string[]; picked: string; range: string; places: string[] };
	let asked = $state.raw<Asked | null>(null);

	const planOf = (view: EditorView, { lift, gapOf }: MoveRequest) =>
		linkedMove(view.deck, view.generation.sceneMetas.scenes, lift.ids, (ids) => gapOf(ids, view));

	export function move(request: MoveRequest) {
		const view = actions.current();
		const { lift, gapOf, done } = request;
		const gap = gapOf(lift.ids, view);
		if (gap === null || (lift.side && unchangedDrop(view.deck, lift.ids, gap, lift.side))) return done(null);
		const plan = view.writable && lift.revision === view.revision ? planOf(view, request) : null;
		if (!plan) return done(dropInGap({ view, actions }, lift, gap) ? lift.ids : null);
		const { order, groups, wide } = plan;
		const numbered = (ids: readonly string[]) => numbers(order.flatMap((id, index) => ids.includes(id) ? [index + 1] : []));
		const places = view.deck.sections ? [
			'고른 슬라이드 · ' + moveText(view.deck, lift.ids, gap, view.deck.segments, lift.side),
			...(wide ? ['함께 옮기기 · ' + moveText(view.deck, wide.ids, wide.gap, view.deck.segments, lift.side)] : [])
		] : [];
		asked = {
			request, plan, places, alone: { lift, gap }, together: wide && { lift: { ...lift, ids: wide.ids }, gap: wide.gap },
			groups: groups.map(numbered), picked: numbered(groups.flat().filter((id) => lift.ids.includes(id))), range: numbered(wide?.ids ?? [])
		};
		shown = true;
	}

	function answer(wanted: Move | null) {
		if (!shown || !asked) return;
		shown = false;
		const { request, plan } = asked;
		const view = actions.current();
		// 지금 덱에서 같은 이동을 처음부터 다시 세어, 물을 때 보인 것과 모두 같을 때만 옮긴다
		const same = JSON.stringify(planOf(view, request)) === JSON.stringify(plan);
		const moved = wanted !== null && same && dropInGap({ view, actions }, wanted.lift, wanted.gap);
		if (wanted && !moved) actions.notify('그사이 덱이 바뀌어 슬라이드를 옮기지 않았습니다. 다시 옮기세요.');
		request.done(moved ? wanted.lift.ids : null);
	}
</script>

<Dialog.Root bind:open={() => shown, (open) => { if (!open) answer(null); }}>
	<Dialog.Content closable={false} class="sm:max-w-md" data-linked-move onCloseAutoFocus={(event) => { event.preventDefault(); asked?.request.back(); }}>
		<Dialog.Header>
			<Dialog.Title>이어진 슬라이드의 연결이 끊깁니다</Dialog.Title>
			<Dialog.Description class="text-balance break-keep">
				{#if asked}{asked.groups.join('과 ')}은 {asked.groups.length > 1 ? '각각 ' : ''}한 장면을 이어서 보여 주는 슬라이드입니다. {asked.together && asked.picked ? `이 가운데 ${asked.picked}만 옮기면` : '이 자리로 옮기면 차례가 바뀌어'} 앞뒤 화면이 이어지지 않습니다.{asked.together ? ` 함께 옮기면 ${asked.range}이 모두 움직입니다.` : ''}{/if}
				{#each asked?.places ?? [] as text (text)}<span class="mt-1 block wrap-anywhere">{text}</span>{/each}
			</Dialog.Description>
		</Dialog.Header>
		<Dialog.Footer>
			<Button variant="outline" onclick={() => answer(null)}>취소</Button>
			<Button variant="outline" onclick={() => answer(asked?.alone ?? null)}>{asked?.together ? '고른 것만 옮기기' : '그대로 옮기기'}</Button>
			{#if asked?.together}{@const { together } = asked}<Button onclick={() => answer(together)}>함께 옮기기</Button>{/if}
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
