/** 덱에 없는 슬라이드의 삭제와 되돌리기. 허브가 남은 내용을 모두 검사하는 데 몇 초가 걸리므로, 화면을 떠나도 결과를 알리도록 화면보다 오래 산다. */
import { SvelteMap } from 'svelte/reactivity';
import * as v from 'valibot';
import { showFailure } from '$hub-ui/parts/failure-toast.ts';
import { hideResult, showResult, showWorking } from '$hub-ui/parts/result-toast.ts';
import type { UnusedRow } from './unused-scenes.client.ts';

/** 목록에서 뺀 것이다. 지우는 중이거나, 지운 뒤 새 목록을 아직 받지 못했다. */
const hidden = new SvelteMap<string, { done: boolean }>();
/** 지금 떠 있는 목록을 다시 받는 일이다. */
let reload: (() => Promise<unknown>) | null = null;
const Receipt = v.object({ commit: v.pipe(v.string(), v.regex(/^[0-9a-f]{40,64}$/)) });
const Refusal = v.object({ message: v.string() });

/** 목록이 떠 있는 동안만 다시 받게 한다. 돌려준 함수로 걷는다. */
export function attachUnused(run: () => Promise<unknown>) {
	reload = run;
	return () => { if (reload === run) reload = null; };
}

export const shown = (rows: readonly UnusedRow[]) => rows.filter(({ id }) => !hidden.has(id));

/** 지금 시작하는 받기는 이미 지운 것을 싣지 않는다. 그 목록을 보이면 돌려준 함수를 부른다. */
export function settleUnused() {
	const done = [...hidden].filter(([, entry]) => entry.done);
	return () => { for (const [id, entry] of done) if (hidden.get(id) === entry) hidden.delete(id); };
}

/** 답을 받지 못했으면 unknown으로 결과를 모른다고 알린다. */
async function send(url: string, body: object, unknown: string): Promise<{ message: string } | { message: null; raw: unknown }> {
	try {
		const response = await fetch(url, {
			method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' }, cache: 'no-store', redirect: 'error'
		});
		const raw: unknown = await response.json().catch(() => null);
		if (response.ok) return { message: null, raw };
		const refusal = v.safeParse(Refusal, raw);
		return { message: refusal.success ? refusal.output.message : unknown };
	} catch {
		return { message: unknown };
	}
}

/** 확인 창 없이 목록에서 먼저 뺀다. 그사이 어디선가 쓰기 시작했으면 서버가 모두 남기고 어디인지 알려 준다. */
export async function removeScenes(url: string, rows: readonly UnusedRow[]): Promise<void> {
	const ids = rows.map(({ id }) => id);
	if (!ids.length || ids.some((id) => hidden.has(id))) return;
	const notice = 'scene-removal:' + ids.join('\n');
	const name = rows.length === 1 ? `「${rows[0].name}」 슬라이드` : `슬라이드 ${rows.length}장`;
	for (const id of ids) hidden.set(id, { done: false });
	showWorking(notice, `${name}${rows.length === 1 ? '를' : '을'} 삭제하는 중입니다.`);
	const unknown = '삭제했는지 확인하지 못했습니다. 목록을 확인해 주세요.';
	const result = await send(url, { remove: rows.map(({ id, tag }) => ({ id, tag })) }, unknown);
	const receipt = result.message === null ? v.safeParse(Receipt, result.raw) : null;
	if (!receipt?.success) {
		// 결과를 모르는 실패도 있다. 목록을 먼저 읽어, 실제로 지워진 것을 되살려 보이지 않는다.
		await reload?.();
		for (const id of ids) hidden.delete(id);
		hideResult(notice);
		return showFailure(`${name}: ${result.message ?? unknown}`, () => void reload?.(), '목록 확인', 'scene-failure:' + notice);
	}
	for (const id of ids) hidden.set(id, { done: true });
	const { commit } = receipt.output;
	showResult(`${name}${rows.length === 1 ? '를' : '을'} 삭제했습니다.`, {
		id: notice, action: { label: '되돌리기', run: () => void restore({ url, ids, name, commit }) }
	});
	await reload?.();
}

type Removed = { url: string; ids: readonly string[]; name: string; commit: string };

async function restore(removed: Removed): Promise<void> {
	const { url, ids, name, commit } = removed;
	const notice = 'scene-restore:' + commit;
	const object = name + (ids.length === 1 ? '를' : '을');
	showWorking(notice, `${object} 되돌리는 중입니다.`);
	const { message } = await send(url, { undelete: commit }, '되돌렸는지 확인하지 못했습니다. 목록을 확인해 주세요.');
	for (const id of ids) hidden.delete(id);
	await reload?.();
	if (message === null) return showResult(`${object} 되돌렸습니다.`, { id: notice });
	hideResult(notice);
	showFailure(`${name}: ${message}`, () => void restore(removed), undefined, 'scene-failure:' + notice);
}
