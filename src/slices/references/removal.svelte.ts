/** 참고, 애셋, 묶음 지우기와 되돌리기. 저장 하나가 몇 초씩 걸리므로, 화면을 떠나도 서버의 답과 알림이 이어지도록 화면보다 오래 산다. */
import { SvelteMap } from 'svelte/reactivity';
import { goto } from '$app/navigation';
import { resolve } from '$app/paths';
import * as v from 'valibot';
import { showFailure } from '$hub-ui/parts/failure-toast.ts';
import { rememberRemoval } from '$hub-ui/parts/recent-removals.svelte.ts';
import { hideResult, showResult, showWorking } from '$hub-ui/parts/result-toast.ts';
import type { RemovalTarget } from './removal.wire.ts';
import { errorMessage } from './screen.wire.ts';

type Kind = '참고' | '애셋' | '묶음';
const objects = { 참고: '참고를', 애셋: '애셋을', 묶음: '묶음을' };
/** tag는 화면이 본 판의 태그다. 그 뒤에 저장된 판은 서버가 지우지 않는다. */
export type Removal = {
	api: string; target: RemovalTarget; kind: Kind; name: string; tag: string;
	/** 지운 뒤 저장하지 않은 판정처럼 화면에만 있는 것을 뺀다. 뺀 것이 있으면 되돌릴 때 다시 넣는 함수를 준다. */
	forget?: (target: RemovalTarget) => (() => void) | undefined;
};
type Hidden = { done: boolean };

/** 목록에서 뺀 자료다. 지우는 중이거나, 지운 뒤 새 목록을 아직 받지 못했다. */
const hidden = new SvelteMap<string, Hidden>();
/** 지금 떠 있는 목록을 다시 받는 일이다. */
const lists = new SvelteMap<string, () => Promise<unknown>>();
const receipt = v.object({ commit: v.pipe(v.string(), v.regex(/^[0-9a-f]{40,64}$/)) });

export const pathOf = (target: RemovalTarget) => 'set' in target ? 'sets/' + target.set : 'items/' + target.item;
const keyOf = ({ api, target }: Pick<Removal, 'api' | 'target'>) => api + '/' + pathOf(target);

/** 목록이 떠 있는 동안만 다시 받게 한다. 돌려준 함수로 걷는다. */
export function attachList(api: string, reload: () => Promise<unknown>) {
	lists.set(api, reload);
	return () => { if (lists.get(api) === reload) lists.delete(api); };
}

/** 지우는 중이거나 지운 자료를 목록에서 뺀다. */
export function present<Listed extends { items: readonly { id: string }[]; sets: readonly { id: string }[] }>(api: string, list: Listed): Listed {
	if (!hidden.size) return list;
	return {
		...list, items: list.items.filter(({ id }) => !hidden.has(keyOf({ api, target: { item: id } }))),
		sets: list.sets.filter(({ id }) => !hidden.has(keyOf({ api, target: { set: id } })))
	};
}

/** 지금 시작하는 받기는 이미 지운 자료를 싣지 않는다. 그 목록을 보이면 돌려준 함수를 불러, 같은 이름의 새 자료를 가리지 않게 한다. */
export function settleOnLoad() {
	const done = [...hidden].filter(([, entry]) => entry.done);
	return () => {
		for (const [key, entry] of done) if (hidden.get(key) === entry) hidden.delete(key);
	};
}

/** 실패한 뒤에는 어느 화면에 있든 목록에서 결과를 확인할 수 있게 한다. */
function check({ api, kind }: Removal) {
	const reload = lists.get(api);
	const name = /\/w\/([^/]+)\/library$/.exec(api)?.[1];
	const page = kind === '애셋' ? 'assets' : 'library';
	void (reload ? reload() : goto(name ? resolve(`/(hub)/w/[name]/${page}`, { name }) : resolve(`/(hub)/(live)/${page}`)));
}

/** 답을 받지 못했으면 결과를 모른다고 알린다. */
async function send(removal: Removal, init: RequestInit, unknown: string) {
	try {
		const { api, target } = removal;
		const response = await fetch(api + '/' + pathOf(target), { ...init, cache: 'no-store', redirect: 'error' });
		const raw: unknown = await response.json().catch(() => null);
		return response.ok ? { ok: true as const, raw } : { ok: false as const, message: errorMessage(raw, unknown) };
	} catch {
		return { ok: false as const, message: unknown };
	}
}

/** 확인 창 없이 목록에서 먼저 뺀다. 화면이 모르는 사용처(덱, 요청)가 있으면 서버가 거절하고 어디인지 알려 준다. */
export async function remove(removal: Removal): Promise<void> {
	const { api, target, kind, name, tag, forget } = removal;
	const key = keyOf(removal);
	if (hidden.has(key)) return;
	const notice = 'library-removal:' + key;
	const unknown = '삭제했는지 확인하지 못했습니다. 목록을 확인해 주세요.';
	hidden.set(key, { done: false });
	const object = `「${name}」 ${objects[kind]}`;
	showWorking(notice, `${object} 삭제하는 중입니다.`);
	// 본문이 없어도 형식을 적는다. SvelteKit은 형식 없는 DELETE를 폼 전송으로 보고 거절한다.
	const result = await send(removal, { method: 'DELETE', headers: { 'Content-Type': 'application/octet-stream', 'If-Match': tag } }, unknown);
	const done = result.ok ? v.safeParse(receipt, result.raw) : null;
	const reload = lists.get(api);
	if (!done?.success) {
		// 결과를 모르는 실패도 있다. 목록을 먼저 읽어, 실제로 지워진 자료를 되살려 보이지 않는다.
		await reload?.();
		hidden.delete(key);
		hideResult(notice);
		showFailure(`「${name}」: ${result.ok ? unknown : result.message}`, () => check(removal), '목록 확인', 'library-failure:' + key);
		return;
	}
	const recall = forget?.(target);
	hidden.set(key, { done: true });
	const kept = kind === '묶음' ? ' 안에 든 참고는 그대로 있습니다.' : recall ? ' 이 화면을 떠나기 전에 되돌리면 저장하지 않은 평가도 돌아옵니다.' : '';
	showResult(`${object} 삭제했습니다.${kept}`, {
		id: notice, action: { label: '되돌리기', run: rememberRemoval(notice, (/\/w\/([^/]+)\/library$/.exec(api)?.[1] ?? '라이브') + ' · ' + kind + ' · ' + name, () => { hideResult(notice); void restore(removal, done.output.commit, recall); }) }
	});
	await reload?.();
}

async function restore(removal: Removal, commit: string, recall?: () => void): Promise<void> {
	const { api, kind, name } = removal;
	const key = keyOf(removal);
	const notice = 'library-restore:' + key;
	const object = `「${name}」 ${objects[kind]}`;
	showWorking(notice, `${object} 되돌리는 중입니다.`);
	const result = await send(removal, {
		method: 'POST', body: JSON.stringify({ undelete: commit }), headers: { 'Content-Type': 'application/json', 'If-None-Match': '*' }
	}, '되돌렸는지 확인하지 못했습니다. 목록을 확인해 주세요.');
	hidden.delete(key);
	await lists.get(api)?.();
	if (result.ok) {
		recall?.();
		return showResult(`${object} 되돌렸습니다.`, { id: notice });
	}
	hideResult(notice);
	showFailure(`「${name}」: ${result.message}`, () => void restore(removal, commit, recall), undefined, 'library-failure:' + key);
}
