/** 덱 목록과 최종본 목록의 삭제와 되돌리기. 목록을 떠나도 서버의 답과 알림이 이어지도록 화면보다 오래 산다. */
import { SvelteMap } from 'svelte/reactivity';
import { showFailure } from '$hub-ui/parts/failure-toast.ts';
import { rememberRemoval } from '$hub-ui/parts/recent-removals.svelte.ts';
import { hideResult, showResult, showWorking } from '$hub-ui/parts/result-toast.ts';
import { forgetCreation } from './deck-creation.svelte.ts';
import type { DeckRemoval } from './ports.ts';
import type { RemovedDecksJson } from './removed-decks.wire.ts';

type Hidden = { done: boolean };
/** etag는 누를 때 목록이 들고 있던 것이고, what은 알림에 적는 종류다. */
type Target = { id: string; name: string; etag: string; workspace?: string; what?: '덱' | '최종본'; ports: DeckRemoval };

/** 목록에서 뺀 덱이다. 지우는 중이거나, 지운 뒤 새 목록을 아직 받지 못했다. */
const hidden = new SvelteMap<string, Hidden>();
/** 지금 떠 있는 덱 목록에 묻는 것이다. has는 감춘 덱까지 세어 마지막에 받은 목록에 있는지, showRemoved는 지운 덱을 되찾는 창을 여는 일이다. */
type Shown = { has(id: string): boolean; showRemoved(): void };
/** 지금 떠 있는 목록을 다시 받는 일이다. 최종본 목록에는 shown이 없다. */
const lists = new SvelteMap<string, { reload(): Promise<void>; shown?: Shown }>();

const spaceOf = (workspace?: string) => workspace ?? '';
const keyOf = ({ id, workspace }: { id: string; workspace?: string }) => spaceOf(workspace) + '/' + id;

/** 목록이 떠 있는 동안만 다시 받게 한다. 돌려준 함수로 걷는다. */
export function attachList(workspace: string | undefined, reload: () => Promise<void>, shown?: Shown) {
	const space = spaceOf(workspace);
	const list = { reload, shown };
	lists.set(space, list);
	return () => { if (lists.get(space) === list) lists.delete(space); };
}

export const isHidden = (id: string, workspace?: string) => hidden.has(keyOf({ id, workspace }));

/** 지금 시작하는 받기는 이미 지운 덱을 싣지 않는다. 그 목록을 보이면 돌려준 함수를 불러, 같은 이름의 새 덱을 가리지 않게 한다. */
export function settleOnLoad() {
	const done = [...hidden].filter(([, entry]) => entry.done);
	return () => {
		for (const [key, entry] of done) if (hidden.get(key) === entry) hidden.delete(key);
	};
}

/** 실패한 뒤에는 어느 화면에 있든 목록에서 결과를 확인할 수 있게 한다. */
async function check(target: Target) {
	const list = lists.get(spaceOf(target.workspace));
	if (!list) return target.ports.openList();
	await list.reload();
	pointToRemoved(target);
}

/**
 * 답을 받지 못한 삭제가 실제로 됐거나 다른 사람이 먼저 지웠으면 되찾을 곳을 알린다. 누가 지웠는지 모르므로 이 삭제의 되돌리기를 만들지 않는다.
 */
function pointToRemoved(target: Target): boolean {
	const shown = lists.get(spaceOf(target.workspace))?.shown;
	if (!shown || shown.has(target.id)) return false;
	showFailure(`「${target.name}」 덱이 목록에 없습니다. 삭제됐으면 ‘최근 삭제한 덱’에서 복원할 수 있습니다.`,
		() => shown.showRemoved(), '최근 삭제한 덱', 'deck-failure:' + keyOf(target));
	return true;
}

/** 여러 덱이 같은 까닭으로 실패해도 어느 덱인지 알 수 있게 이름을 앞에 적고, 제목이 같은 덱의 알림도 따로 남긴다. */
function fail(target: Omit<Target, 'etag'>, reason: string, run: () => void, action?: string) {
	showFailure(`「${target.name}」: ${reason}`, run, action, 'deck-failure:' + keyOf(target));
}

/** 확인 창 없이 목록에서 먼저 뺀다. 화면이 본 판의 태그를 보내, 그 뒤에 저장된 판은 서버가 지우지 않는다. */
export async function removeDeck(target: Target): Promise<void> {
	const { id, name, etag, workspace, what = '덱', ports } = target;
	const key = keyOf(target);
	if (hidden.has(key)) return;
	const notice = 'deck-removal:' + key;
	hidden.set(key, { done: false });
	forgetCreation(id, workspace);
	showWorking(notice, `「${name}」 ${what}을 삭제하는 중입니다.`);
	const result = await ports.deleteDeckFile({ id, workspace, etag });
	const list = lists.get(spaceOf(workspace));
	if (!result.ok) {
		// 결과를 모르는 실패도 있다. 목록을 먼저 읽어, 실제로 지워진 덱을 되살려 보이지 않는다.
		await list?.reload();
		hidden.delete(key);
		hideResult(notice);
		if (!pointToRemoved(target)) fail(target, result.message, () => void check(target), '목록 확인');
		return;
	}
	hidden.set(key, { done: true });
	const undo = () => { hideResult(notice); void restoreDeck(target, result.commit); };
	showResult(`「${name}」 ${what}을 삭제했습니다.`, {
		// 덱은 저장소에서 읽은 목록에서 언제든 되찾는다. 이 탭의 「최근 삭제」에는 그런 목록이 없는 최종본만 남긴다.
		id: notice, action: { label: '되돌리기', run: what === '최종본' ? rememberRemoval(notice, '라이브 · 최종본 · ' + name, undo) : undo }
	});
	await list?.reload();
}

/**
 * 지운 덱의 목록에서 고른 덱을 되돌린다. 카드가 어디에 놓일지 모르므로 마치면 알린다. 서버는 앞선 삭제의 커밋도 받는다. 창이나 알림이 떠 있는
 * 사이 덱을 되살려 고치고 다시 지웠을 수 있으므로, 보낼 때마다 목록을 새로 읽어 고른 줄이 아직 마지막 삭제인지 확인한다.
 */
export async function restoreRemoved(target: Omit<Target, 'etag' | 'what'>, commit: string, recorded: () => Promise<RemovedDecksJson | null>): Promise<void> {
	const notice = 'deck-restore:' + keyOf(target);
	const again = () => void restoreRemoved(target, commit, recorded);
	hideResult('deck-removal:' + keyOf(target));
	showWorking(notice, `「${target.name}」 덱을 되돌리는 중입니다.`);
	const list = await recorded();
	if (list?.decks.find(({ id }) => id === target.id)?.commit === commit) return restoreDeck(target, commit, again);
	const shown = lists.get(spaceOf(target.workspace));
	await shown?.reload();
	hideResult(notice);
	if (!list) fail(target, '삭제 기록을 확인하지 못해 되돌리지 않았습니다.', again);
	else if (shown?.shown?.has(target.id)) fail(target, '같은 이름의 덱이 있어 되돌리지 못했습니다.', again);
	else {
		fail(target, '그 사이 삭제 기록이 바뀌어 되돌리지 않았습니다. 목록에서 다시 골라 주세요.',
			() => { if (shown?.shown) shown.shown.showRemoved(); else void target.ports.openList(); }, '최근 삭제한 덱');
	}
}

/** again은 목록에서 고른 복원이 실패했을 때 처음부터 다시 하는 일이다. */
async function restoreDeck(target: Omit<Target, 'etag'>, commit: string, again?: () => void): Promise<void> {
	const { id, name, workspace, what = '덱', ports } = target;
	const notice = 'deck-restore:' + keyOf(target);
	showWorking(notice, `「${name}」 ${what}을 되돌리는 중입니다.`);
	const result = await ports.restoreDeckFile({ id, workspace, commit });
	hidden.delete(keyOf(target));
	const list = lists.get(spaceOf(workspace));
	await list?.reload();
	if (!result.ok) {
		hideResult(notice);
		fail(target, result.message, again ?? (() => void restoreDeck(target, commit)));
	} else if (list && !again) hideResult(notice);
	else showResult(`「${name}」 ${what}을 되돌렸습니다.`, { id: notice });
}
