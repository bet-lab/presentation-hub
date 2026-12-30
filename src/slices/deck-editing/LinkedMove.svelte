<!--
	슬라이드 옮기기를 맡는다. 목록과 전체 보기가 함께 쓴다. 이어진 슬라이드의 일부만 옮겨 연결이 끊기면 옮기기 전에 묻고, 아니면 바로 옮긴다.
-->
<script lang="ts">
	import * as Dialog from '$hub-ui/parts/dialog/index.ts';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import type { EditorActions } from './editor.client.ts';
	import { dropInGap, type MoveLift, type MoveRequest } from './segment-list.client.ts';
	import { isSettled, linkedRest } from './segment-order.client.ts';
	import { numbers } from './take-removal.client.ts';

	let { actions }: { actions: EditorActions } = $props();
	let shown = $state(false);
	/** together는 나머지까지 함께 옮기는 것. 함께 옮기면 차례가 그대로인 자리면 null이다 */
	type Move = { lift: MoveLift; gap: number };
	let asked = $state.raw<{ request: MoveRequest; alone: Move; together: Move | null; group: string; picked: string } | null>(null);

	export function move(request: MoveRequest) {
		const view = actions.current();
		const { segments } = view.deck;
		const { lift, gapOf, done } = request;
		const gap = gapOf(lift.ids);
		if (gap === null) return done(null);
		const rest = view.writable && lift.revision === view.revision ? linkedRest(segments, lift.ids, gap) : [];
		if (!rest.length) return done(dropInGap({ view, actions }, lift, gap) ? lift.ids : null);
		const all = segments.flatMap(({ id }) => rest.includes(id) || lift.ids.includes(id) ? [id] : []);
		const wide = gapOf(all);
		const parts = new Set(segments.flatMap(({ id, part }) => rest.includes(id) ? [part] : []));
		const linked = segments.filter(({ part }) => part !== undefined && parts.has(part)).map(({ id }) => id);
		const numbered = (ids: readonly string[]) => numbers(segments.flatMap(({ id }, index) => ids.includes(id) ? [index + 1] : []));
		asked = {
			request, alone: { lift, gap }, group: numbered(linked), picked: numbered(linked.filter((id) => lift.ids.includes(id))),
			together: wide === null || isSettled(segments, all, wide) ? null : { lift: { ...lift, ids: all }, gap: wide }
		};
		shown = true;
	}

	function answer(wanted: Move | null) {
		if (!shown || !asked) return;
		shown = false;
		const { done } = asked.request;
		const moved = wanted !== null && dropInGap({ view: actions.current(), actions }, wanted.lift, wanted.gap);
		if (wanted && !moved) actions.notify('그사이 덱이 바뀌어 슬라이드를 옮기지 않았습니다. 다시 옮기세요.');
		done(moved ? wanted.lift.ids : null);
	}
</script>

<Dialog.Root bind:open={() => shown, (open) => { if (!open) answer(null); }}>
	<Dialog.Content closable={false} class="sm:max-w-md" data-linked-move onCloseAutoFocus={(event) => { event.preventDefault(); asked?.request.back(); }}>
		<Dialog.Header>
			<Dialog.Title>이어진 슬라이드의 연결이 끊깁니다</Dialog.Title>
			<Dialog.Description>
				{#if asked}{asked.group}은 한 장면을 이어서 보여 주는 슬라이드입니다. {asked.together ? `이 가운데 ${asked.picked}만 옮기면` : '이 자리로 옮기면 차례가 바뀌어'} 앞뒤 화면이 이어지지 않습니다.{/if}
			</Dialog.Description>
		</Dialog.Header>
		<Dialog.Footer>
			<Button variant="outline" onclick={() => answer(null)}>취소</Button>
			<Button variant="outline" onclick={() => answer(asked?.alone ?? null)}>{asked?.together ? '고른 것만 옮기기' : '그대로 옮기기'}</Button>
			{#if asked?.together}{@const { together } = asked}<Button onclick={() => answer(together)}>함께 옮기기</Button>{/if}
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
