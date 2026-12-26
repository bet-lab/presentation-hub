/**
 * 장면 화면이 덱에 넣으려고 주소에 실어 보낸 장면을 지금 구간 뒤에 한 번 넣는다.
 * 넣는 길과 되돌리는 길은 구간 목록에서 넣을 때와 같다. 주소에서 먼저 거둔 뒤에 넣으므로 새로 고치거나 앞뒤로 오가도 다시 들어가지 않는다.
 */
import { onDestroy, untrack } from 'svelte';
import { hideResult, showResult } from '$hub-ui/parts/result-toast.ts';
import type { openEditorTab } from './editor-tab.svelte.ts';
import type { EditorProps, EditorView } from './editor.client.ts';
import type { DeckJson } from './format.wire.ts';
import { afterSelection, insertScene } from './segment-list.client.ts';

type Arrival = NonNullable<EditorProps['arrival']>;

const TOLD = 'deck-arrival';
const HELD = '저장이 잠시 멈춰 있어 장면을 아직 넣지 않았습니다. 풀리면 이어서 넣습니다.';

/** 넣지 못하는 까닭. 넣을 수 있으면 null 이다 */
function refusal(view: EditorView, { scene }: Arrival) {
	if (view.peek) return '지난 버전을 보는 중이라 장면을 넣지 않았습니다. 지금 버전으로 돌아가 다시 넣으세요.';
	if (view.readOnly) return '읽기 전용 덱이라 장면을 넣지 못했습니다.';
	const meta = view.generation.sceneMetas.scenes.find(({ id }) => id === scene);
	if (!meta) return '넣으려던 장면이 이 작업 공간에 없습니다.';
	return Object.hasOwn(view.previews, scene) ? null : `‘${meta.name}’ 장면은 미리보기를 그리지 못해 넣지 못했습니다.`;
}

export function takeArrival(read: () => EditorProps, tab: ReturnType<typeof openEditorTab>) {
	const { actions } = tab.session;
	let waiting = false;
	/** 넣은 직후의 덱. 그 뒤에 덱이 바뀌면 되돌리기가 다른 편집을 되돌리므로 알림을 걷는다 */
	let placed = $state.raw<DeckJson | null>(null);

	/** 넣거나 넣지 못한다고 말할 수 있다. 덱을 여는 동안과 저장이 잠깐 막힌 동안에는 아니다 */
	const settled = () => {
		const { view, save } = tab.snapshot ?? {};
		return !save?.hold && !!(view?.writable || view?.readOnly || view?.peek);
	};

	function place(arrival: Arrival) {
		const view = actions.current();
		const problem = refusal(view, arrival);
		if (problem) {
			actions.notify(problem);
			arrival.taken();
			return;
		}
		const index = afterSelection(view);
		const name = view.generation.sceneMetas.scenes.find((meta) => meta.id === arrival.scene)?.name;
		arrival.taken();
		if (!insertScene({ view, actions }, arrival.scene, index)) return;
		placed = actions.current().deck;
		showResult(`‘${name}’ 장면을 ${index + 1}번째 구간으로 넣었습니다.`, {
			id: TOLD, action: { label: '되돌리기', run: () => tab.run('undo') }
		});
	}

	$effect(() => {
		const { arrival } = read();
		if (!arrival) return;
		if (settled()) untrack(() => place(arrival));
		else if (tab.snapshot?.view && tab.snapshot.save.hold && !waiting) {
			waiting = true;
			untrack(() => actions.notify(HELD));
		}
	});

	$effect(() => {
		if (!placed || tab.snapshot?.view?.deck === placed) return;
		placed = null;
		hideResult(TOLD);
	});

	onDestroy(() => hideResult(TOLD));
}
