/** 덱에 없는 슬라이드의 삭제와 되돌리기. 허브가 남은 내용을 모두 검사하는 데 몇 초가 걸리므로, 화면을 떠나도 결과를 알리도록 화면보다 오래 산다. */
import { SvelteMap } from 'svelte/reactivity';
import { goto } from '$app/navigation';
import { resolve } from '$app/paths';
import * as v from 'valibot';
import { showFailure } from '$hub-ui/parts/failure-toast.ts';
import { rememberRemoval, removedNames } from '$hub-ui/parts/recent-removals.svelte.ts';
import { hideResult, showResult, showWorking } from '$hub-ui/parts/result-toast.ts';
import { sendRemoval } from '$hub-ui/parts/send-removal.ts';
import type { UnusedRow } from './unused-scenes.client.ts';

/** 목록에서 뺀 것이다. 지우는 중이거나, 지운 뒤 새 목록을 아직 받지 못했다. */
const hidden = new SvelteMap<string, { done: boolean }>();
/** 지금 떠 있는 목록이다. seen은 찾거나 덱 하나를 보느라 가려지지 않았는지다. */
type List = { reload(): Promise<unknown>; seen(): boolean };
let list: List | null = null;
const Receipt = v.object({ commit: v.pipe(v.string(), v.regex(/^[0-9a-f]{40,64}$/)) });
/** used는 쓰는 곳이 있어 모두 남겼을 때 그 슬라이드다. */
const Refusal = v.object({ message: v.string(), used: v.optional(v.array(v.object({ id: v.string() })), []) });
/** 되돌리기의 답을 기다리는 시간이다. */
const ANSWER_MS = 5 * 60_000;

/** 목록이 떠 있는 동안만 다시 받게 한다. 돌려준 함수로 걷는다. */
export function attachUnused(opened: List) {
	list = opened;
	return () => { if (list === opened) list = null; };
}

export const shown = (rows: readonly UnusedRow[]) => rows.filter(({ id }) => !hidden.has(id));

/** 지금 시작하는 받기는 이미 지운 것을 싣지 않는다. 그 목록을 보이면 돌려준 함수를 부른다. */
export function settleUnused() {
	const done = [...hidden].filter(([, entry]) => entry.done);
	return () => { for (const [id, entry] of done) if (hidden.get(id) === entry) hidden.delete(id); };
}

/** 실패한 뒤에는 어느 화면에 있든 목록에서 결과를 확인할 수 있게 한다. 목록이 가려져 있으면 찾는 말과 덱을 뺀 주소로 간다. */
function check() {
	void list?.reload();
	if (!list?.seen()) void goto(resolve('/(hub)/(live)/slides'));
}

const post = (body: object, more: Record<string, string> = {}): RequestInit =>
	({ method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', ...more }, cache: 'no-store', redirect: 'error' });

/** 서버가 적은 까닭이다. 답을 받지 못했으면 unknown으로 결과를 모른다고 알린다. */
function refusal(raw: unknown, unknown: string) {
	const read = v.safeParse(Refusal, raw);
	return read.success ? read.output.message : unknown;
}

/**
 * 확인 창 없이 목록에서 먼저 뺀다. 그사이 어디선가 쓰기 시작했으면 서버가 모두 남기고 어디인지 알려 준다. 돌려주는 것은 화면이 다시 골라 둘
 * 슬라이드다. 바뀐 것이 있어 다시 보아야 하면 비어 있고, 아니면 쓰는 것만 뺀다.
 */
export async function removeScenes(url: string, rows: readonly UnusedRow[]): Promise<UnusedRow[]> {
	// 고른 차례가 달라도 같은 것을 지우면 알림과 「최근 삭제」의 한 자리를 쓴다.
	const ids = rows.map(({ id }) => id).sort();
	if (!ids.length || ids.some((id) => hidden.has(id))) return [];
	const notice = 'scene-removal:' + ids.join('\n');
	const name = rows.length === 1 ? `「${rows[0].name}」 슬라이드` : `슬라이드 ${rows.length}장`;
	for (const id of ids) hidden.set(id, { done: false });
	showWorking(notice, `${name}${rows.length === 1 ? '를' : '을'} 삭제하는 중입니다.`);
	const unknown = '삭제했는지 확인하지 못했습니다. 목록을 확인해 주세요.';
	const body = { remove: rows.map(({ id, tag }) => ({ id, tag })) };
	const result = await sendRemoval({
		remove: (signal, headers) => fetch(url, { ...post(body, headers), signal }), ask: (signal, search) => fetch(url + search, { cache: 'no-store', redirect: 'error', signal })
	}, (raw) => {
		const receipt = v.safeParse(Receipt, raw);
		return receipt.success ? receipt.output : null;
	});
	if (!result.ok) {
		// 지웠는지 모르면 새 목록을 받을 때까지 감춰 둔다. 이미 없는 슬라이드를 다시 고르게 하지 않는다.
		if (!result.sure) for (const id of ids) hidden.set(id, { done: true });
		await list?.reload();
		if (result.sure) for (const id of ids) hidden.delete(id);
		hideResult(notice);
		showFailure(`${name}: ${refusal(result.raw, unknown)}`, check, '목록 확인', 'scene-failure:' + notice);
		const read = v.safeParse(Refusal, result.raw);
		return result.same ? rows.filter(({ id }) => !(read.success && read.output.used.some((entry) => entry.id === id))) : [];
	}
	for (const id of ids) hidden.set(id, { done: true });
	const { commit } = result.value;
	const listed = '라이브 · ' + removedNames('슬라이드', rows.map((row) => row.name), '장');
	showResult(`${name}${rows.length === 1 ? '를' : '을'} 삭제했습니다.`, {
		id: notice, action: { label: '되돌리기', run: rememberRemoval(notice, listed, () => { hideResult(notice); void restore({ url, ids, name, commit }); }) }
	});
	await list?.reload();
	return [];
}

/** 되돌리지 못한 까닭이다. 되돌렸으면 null이다. */
async function undo(url: string, commit: string) {
	const unknown = '되돌렸는지 확인하지 못했습니다. 목록을 확인해 주세요.';
	try {
		const response = await fetch(url, { ...post({ undelete: commit }), signal: AbortSignal.timeout(ANSWER_MS) });
		return response.ok ? null : refusal(await response.json().catch(() => null), unknown);
	} catch {
		return unknown;
	}
}

type Removed = { url: string; ids: readonly string[]; name: string; commit: string };

async function restore(removed: Removed): Promise<void> {
	const { url, ids, name, commit } = removed;
	const notice = 'scene-restore:' + commit;
	const object = name + (ids.length === 1 ? '를' : '을');
	showWorking(notice, `${object} 되돌리는 중입니다.`);
	const message = await undo(url, commit);
	for (const id of ids) hidden.delete(id);
	await list?.reload();
	if (message === null) return showResult(`${object} 되돌렸습니다.`, { id: notice });
	hideResult(notice);
	showFailure(`${name}: ${message}`, () => void restore(removed), undefined, 'scene-failure:' + notice);
}
