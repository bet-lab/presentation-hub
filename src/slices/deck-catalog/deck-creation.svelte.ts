/** 덱을 만드는 일. 창을 닫거나 목록을 떠나도 서버의 답과 알림이 이어지도록 화면보다 오래 산다. */
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import { showFailure } from '$hub-ui/parts/failure-toast.ts';
import { hideResult, showResult, showWorking } from '$hub-ui/parts/result-toast.ts';
import { sendDeck, type DeckDraft, type DeckRefusal } from './create-deck.client.ts';
import { rememberCreation } from './creation-time.client.ts';
import type { DeckCreation } from './ports.ts';

type Order = { draft: DeckDraft; ports: DeckCreation; exists(id: string): Promise<boolean> };
type Reopen = (draft: DeckDraft, refusal: DeckRefusal) => void;

const making = new SvelteSet<string>();
/** 지금 떠 있는 목록의 만들기 창 */
const windows = new SvelteMap<string, Reopen>();
/** 목록을 열면 다시 보일 창 */
const waiting = new SvelteMap<string, { draft: DeckDraft; refusal: DeckRefusal }>();

const spaceOf = (workspace?: string) => workspace ?? '';
const keyOf = (id: string, workspace?: string) => spaceOf(workspace) + '/' + id;

/** 만드는 중인 덱은 아직 목록에 없다. 같은 이름을 다시 쓰지 않게 한다. */
export const isMaking = (id: string, workspace?: string) => making.has(keyOf(id, workspace));

const noticeOf = (key: string) => 'deck-creation:' + key;

/** 지웠거나 이미 연 덱을 여는 알림을 남기지 않는다. */
export const forgetCreation = (id: string, workspace?: string) => hideResult(noticeOf(keyOf(id, workspace)));

/** 목록이 떠 있는 동안 그 창에서 다시 열게 한다. 다른 화면에서 누른 「다시 열기」는 여기서 이어받는다. */
export function attachWindow(workspace: string | undefined, open: Reopen) {
	const space = spaceOf(workspace);
	windows.set(space, open);
	const held = waiting.get(space);
	waiting.delete(space);
	if (held) open(held.draft, held.refusal);
	return () => { if (windows.get(space) === open) windows.delete(space); };
}

/** 창이 보고 있는 동안에는 answer가 답하고, leave를 부른 뒤에는 알림이 답한다. */
export function startDeck({ draft, ports, exists }: Order) {
	const { workspace } = ports;
	const key = keyOf(draft.id, workspace);
	const notice = noticeOf(key);
	const name = draft.title.trim() || draft.id;
	const since = performance.now();
	let left = false;
	let settled = false;

	/** 적은 제목과 id를 잃지 않게 그대로 다시 연다. */
	function reopen(refusal: DeckRefusal) {
		const space = spaceOf(workspace);
		const open = windows.get(space);
		if (open) return open(draft, refusal);
		waiting.set(space, { draft, refusal });
		void ports.openList();
	}

	function tell(refusal: DeckRefusal | null) {
		if (!refusal) {
			showResult(`「${name}」 덱을 만들었습니다.`, {
				id: notice, action: { label: '덱 열기', run: () => void ports.openEditor(draft.id) }
			});
			return;
		}
		hideResult(notice);
		showFailure(`「${name}」: ${refusal.message}`, () => reopen(refusal), '다시 열기', 'deck-creation-failure:' + key);
	}

	making.add(key);
	const answer = sendDeck(ports, draft, exists).then((refusal) => {
		making.delete(key);
		settled = true;
		if (!refusal) rememberCreation(performance.now() - since);
		if (left) tell(refusal);
		return refusal;
	});

	return {
		since, answer,
		/** 창을 닫거나 목록을 떠난다. 일은 그대로 두고 알림으로 옮긴다. */
		leave() {
			if (left || settled) return;
			left = true;
			showWorking(notice, `「${name}」 덱을 만드는 중입니다.`);
		},
		/** 만든 뒤 편집기가 열리기 전에 창을 닫았다. 편집기에 이르면 그 화면이 알림을 걷는다. */
		announce() { tell(null); }
	};
}
