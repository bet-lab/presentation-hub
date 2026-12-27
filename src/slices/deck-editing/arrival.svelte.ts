/**
 * 장면 화면과 애셋 화면이 덱에 넣으려고 주소에 실어 보낸 장면을 한 번 넣는다. 주소에 구간이 있으면 그 뒤, 없으면 덱의 끝이다. 애셋이 함께 왔으면 「큰 그림」에 담는다.
 * 넣는 길과 되돌리는 길은 구간 목록에서 넣을 때와 같다. 주소에서 먼저 거둔 뒤에 넣으므로 새로 고치거나 앞뒤로 오가도 다시 들어가지 않는다.
 */
import { onDestroy, untrack } from 'svelte';
import { clearFailure, showFailure } from '$hub-ui/parts/failure-toast.ts';
import { hideResult, showResult } from '$hub-ui/parts/result-toast.ts';
import type { openEditorTab } from './editor-tab.svelte.ts';
import type { EditorProps, EditorView } from './editor.client.ts';
import type { DeckJson } from './format.wire.ts';
import { readInspectorLibrary } from './inspector.wire.ts';
import { afterSelection, insertScene } from './segment-list.client.ts';

type Arrival = NonNullable<EditorProps['arrival']>;

/** 그림 애셋을 담는 장면. 칸의 이름은 그 장면의 선언(src/scenes/full-image)을 따른다 */
const PICTURE = 'full-image';
const TOLD = 'deck-arrival';
const HELD = '저장이 잠시 멈춰 있어 슬라이드를 아직 넣지 않았습니다. 풀리면 이어서 넣습니다.';
const WRITING = '쓰던 글을 마치면 슬라이드를 넣습니다.';
const UNREAD = '애셋 목록을 읽지 못해 그림을 넣지 못했습니다.';

/** 넣지 못하는 까닭. 넣을 수 있으면 null 이다 */
function refusal(view: EditorView, { scene }: Arrival, asset: unknown) {
	if (view.peek) return '지난 버전을 보는 중이라 슬라이드를 넣지 않았습니다. 지금 버전으로 돌아가 다시 넣으세요.';
	if (view.readOnly) return '읽기 전용 덱이라 슬라이드를 넣지 못했습니다.';
	const meta = view.generation.sceneMetas.scenes.find(({ id }) => id === scene);
	if (!meta) return '넣으려던 슬라이드가 여기에 없습니다.';
	if (!Object.hasOwn(view.previews, scene)) return `‘${meta.name}’ 슬라이드는 미리보기를 그리지 못해 넣지 못했습니다.`;
	return asset === undefined ? '넣으려던 애셋이 여기에 없습니다.' : null;
}

export function takeArrival(read: () => EditorProps, tab: ReturnType<typeof openEditorTab>) {
	const { actions } = tab.session;
	const left = new AbortController();
	let busy = $state(false);
	/** 넣은 직후의 덱. 그 뒤에 덱이 바뀌면 되돌리기가 다른 편집을 되돌리므로 알림을 걷는다 */
	let placed = $state.raw<DeckJson | null>(null);

	/** 넣을 것이 왔는데 아직 넣지 못하는 까닭. 넣으면 새 구간으로 옮겨 가므로, 칸에 쓰던 글이 있으면 마칠 때까지 기다린다 */
	const notice = $derived.by(() => {
		if (!read().arrival || !tab.snapshot?.view) return null;
		const { save, drafting, view } = tab.snapshot;
		if (save.hold) return HELD;
		return drafting && view.writable ? WRITING : null;
	});

	/** 넣거나 넣지 못한다고 말할 수 있다. 덱을 여는 동안과 저장이 잠깐 막힌 동안, 글을 쓰는 동안에는 아니다 */
	const settled = () => {
		const { view } = tab.snapshot ?? {};
		return !notice && !!(view?.writable || view?.readOnly || view?.peek);
	};

	/** 이 공간의 애셋. 없으면 undefined 이고, 목록을 읽지 못하면 던진다 */
	async function find(id: string) {
		const { workspace } = read();
		const base = workspace === undefined ? '/api' : '/api/w/' + encodeURIComponent(workspace);
		const response = await fetch(base + '/library', { cache: 'no-store', redirect: 'error', signal: left.signal });
		if (!response.ok) throw new Error('애셋 목록을 읽지 못했다');
		return readInspectorLibrary(await response.json()).assets.find((row) => row.id === id && row.kind !== 'video');
	}

	async function place(arrival: Arrival) {
		busy = true;
		const { scene, asset: id } = arrival;
		let asset: Awaited<ReturnType<typeof find>> | null = null;
		try {
			if (id && scene === PICTURE) asset = await find(id);
		} catch {
			if (!left.signal.aborted) showFailure(UNREAD, () => void place(arrival));
			return;
		}
		if (left.signal.aborted) return;
		busy = false;
		// 애셋을 찾는 사이에 저장이 막히거나, 글을 쓰기 시작했거나, 화면을 떠나기 시작했으면 넣지 않는다. 다시 넣을 수 있게 되면 아래 효과가 부른다
		if (!settled() || !read().arrival) return;
		const view = actions.current();
		const problem = refusal(view, arrival, asset);
		if (problem) {
			actions.notify(problem);
			arrival.taken();
			return;
		}
		// 그림과 설명 말고 장면이 요구하는 칸은 미리보기의 값을 그대로 쓴다
		const previews = asset ? { ...view.previews, [scene]: { ...view.previews[scene], image: asset.ref, caption: asset.title } } : view.previews;
		const index = arrival.atEnd ? view.deck.segments.length : afterSelection(view);
		const name = view.generation.sceneMetas.scenes.find((meta) => meta.id === scene)?.name;
		arrival.taken();
		if (!insertScene({ view: { ...view, previews }, actions }, scene, index)) return;
		placed = actions.current().deck;
		showResult(asset ? `‘${asset.title}’ 그림을 ${index + 1}번째 슬라이드로 넣었습니다.` : `‘${name}’ 슬라이드를 ${index + 1}번째에 넣었습니다.`, {
			id: TOLD, action: { label: '되돌리기', run: () => tab.run('undo') }
		});
	}

	$effect(() => {
		const { arrival } = read();
		if (arrival && !busy && settled()) untrack(() => void place(arrival));
	});

	$effect(() => {
		if (!placed || tab.snapshot?.view?.deck === placed) return;
		placed = null;
		hideResult(TOLD);
	});

	onDestroy(() => {
		left.abort();
		hideResult(TOLD);
		clearFailure(UNREAD);
	});

	return { get notice() { return notice; } };
}
