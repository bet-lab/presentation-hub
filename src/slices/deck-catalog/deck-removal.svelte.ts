/** 덱 목록의 삭제와 되돌리기. 목록을 떠나도 서버의 답과 알림이 이어지도록 화면보다 오래 산다. */
import { SvelteMap } from 'svelte/reactivity';
import { showFailure } from '$hub-ui/parts/failure-toast.ts';
import { hideResult, showResult, showWorking } from '$hub-ui/parts/result-toast.ts';
import { sourceTag } from './create-deck.client.ts';
import type { DeckRemoval } from './ports.ts';

/** 서버가 후보를 검사하는 시간까지 기다린다. */
const WAIT_MS = 120_000;

type Hidden = { done: boolean };
type Target = { id: string; name: string; url: string; workspace?: string; ports: DeckRemoval };

/** 목록에서 뺀 덱이다. 지우는 중이거나, 지운 뒤 새 목록을 아직 받지 못했다. */
const hidden = new SvelteMap<string, Hidden>();
/** 지금 떠 있는 목록을 다시 받는 일이다. */
const lists = new SvelteMap<string, () => Promise<void>>();

const spaceOf = (workspace?: string) => workspace ?? '';
const keyOf = ({ id, workspace }: { id: string; workspace?: string }) => spaceOf(workspace) + '/' + id;

/** 목록이 떠 있는 동안만 다시 받게 한다. 돌려준 함수로 걷는다. */
export function attachList(workspace: string | undefined, reload: () => Promise<void>) {
	const space = spaceOf(workspace);
	lists.set(space, reload);
	return () => { if (lists.get(space) === reload) lists.delete(space); };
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
function check({ workspace, ports }: Target) {
	const reload = lists.get(spaceOf(workspace));
	void (reload ? reload() : ports.openList());
}

/** 확인 창 없이 목록에서 먼저 뺀다. 태그는 누른 때 읽어, 그 뒤에 저장된 판은 지우지 않는다. */
export async function removeDeck(target: Target): Promise<void> {
	const { id, name, url, workspace, ports } = target;
	const key = keyOf(target);
	if (hidden.has(key)) return;
	const notice = 'deck-removal:' + key;
	hidden.set(key, { done: false });
	showWorking(notice, `「${name}」 덱을 지우는 중입니다`);
	const signal = AbortSignal.timeout(WAIT_MS);
	const etag = await sourceTag(url, signal);
	const result = etag ? await ports.deleteDeckFile({ id, workspace, etag, signal })
		: { ok: false as const, message: '덱을 확인하지 못해 지우지 않았습니다.' };
	const reload = lists.get(spaceOf(workspace));
	if (!result.ok) {
		// 결과를 모르는 실패도 있다. 목록을 먼저 읽어, 실제로 지워진 덱을 되살려 보이지 않는다.
		await reload?.();
		hidden.delete(key);
		hideResult(notice);
		showFailure(result.message, () => check(target), '목록 확인');
		return;
	}
	hidden.set(key, { done: true });
	showResult(`「${name}」 덱을 지웠습니다`, {
		id: notice, action: { label: '되돌리기', run: () => void restoreDeck(target, result.commit) }
	});
	await reload?.();
}

async function restoreDeck(target: Target, commit: string): Promise<void> {
	const { id, name, workspace, ports } = target;
	const notice = 'deck-restore:' + keyOf(target);
	showWorking(notice, `「${name}」 덱을 되돌리는 중입니다`);
	const result = await ports.restoreDeckFile({ id, workspace, commit, signal: AbortSignal.timeout(WAIT_MS) });
	hidden.delete(keyOf(target));
	const reload = lists.get(spaceOf(workspace));
	await reload?.();
	if (!result.ok) {
		hideResult(notice);
		showFailure(result.message, () => void restoreDeck(target, commit));
	} else if (reload) hideResult(notice);
	else showResult(`「${name}」 덱을 되돌렸습니다`, { id: notice });
}
