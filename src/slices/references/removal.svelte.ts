/** 참고, 애셋, 묶음 지우기와 되돌리기. 저장 하나가 몇 초씩 걸리므로, 화면을 떠나도 서버의 답과 알림이 이어지도록 화면보다 오래 산다. */
import { SvelteMap } from 'svelte/reactivity';
import { goto } from '$app/navigation';
import { resolve } from '$app/paths';
import * as v from 'valibot';
import { showFailure } from '$hub-ui/parts/failure-toast.ts';
import { rememberRemoval, removedNames } from '$hub-ui/parts/recent-removals.svelte.ts';
import { hideResult, showResult, showWorking } from '$hub-ui/parts/result-toast.ts';
import { type Reply, sendRemoval } from '$hub-ui/parts/send-removal.ts';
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
/** 지우거나 되돌리는 요청 하나와 그것을 부르는 이름이다. label은 실패를 알릴 때, object는 결과를 알릴 때, listed는 「최근 삭제」에 쓴다. */
type Work = {
	api: string; kind: Kind; keys: readonly string[]; label: string; object: string; listed: string; erase: Call;
	undelete(commit: string): Call; forget?: () => (() => void) | undefined;
};
type Refused = Exclude<Reply<unknown>, { ok: true }>;
type Call = { path: string; init: { method: string; body?: string; headers: Record<string, string> } };

/** 목록에서 뺀 자료다. 지우는 중이거나, 지운 뒤 새 목록을 아직 받지 못했다. */
const hidden = new SvelteMap<string, Hidden>();
/** 지금 떠 있는 목록을 다시 받는 일이다. */
const lists = new SvelteMap<string, () => Promise<unknown>>();
const receipt = v.object({ commit: v.pipe(v.string(), v.regex(/^[0-9a-f]{40,64}$/)) });
/** 쓰는 곳이 있어 모두 남겼으면 그 자료다. */
const inUse = v.object({ used: v.optional(v.array(v.object({ id: v.string() })), []) });
/** 되돌리기의 답을 기다리는 시간이다. */
const ANSWER_MS = 5 * 60_000;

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

/** 실험의 자료면 그 실험의 이름이다. */
const workspaceOf = (api: string) => /\/w\/([^/]+)\/library$/.exec(api)?.[1];

/** 실패한 뒤에는 어느 화면에 있든 목록에서 결과를 확인할 수 있게 한다. */
function check({ api, kind }: Work) {
	const reload = lists.get(api);
	const name = workspaceOf(api);
	const page = kind === '애셋' ? 'assets' : 'library';
	void (reload ? reload() : goto(name ? resolve(`/(hub)/w/[name]/${page}`, { name }) : resolve(`/(hub)/(live)/${page}`)));
}

/** 되돌리지 못한 까닭이다. 되돌렸으면 null이고, 답을 받지 못했으면 unknown으로 결과를 모른다고 알린다. */
async function undo(api: string, { path, init }: Call, unknown: string) {
	try {
		const response = await fetch(api + '/' + path, { ...init, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(ANSWER_MS) });
		return response.ok ? null : errorMessage(await response.json().catch(() => null), unknown);
	} catch {
		return unknown;
	}
}

/** 참고, 애셋, 묶음 하나를 지운다. */
export async function remove(removal: Removal): Promise<void> {
	const { api, target, kind, name, tag, forget } = removal;
	const path = pathOf(target);
	await erase({
		api, kind, keys: [keyOf(removal)], label: `「${name}」`, object: `「${name}」 ${objects[kind]}`, listed: `${kind} · ${name}`,
		// 본문이 없어도 형식을 적는다. SvelteKit은 형식 없는 DELETE를 폼 전송으로 보고 거절한다.
		erase: { path, init: { method: 'DELETE', headers: { 'Content-Type': 'application/octet-stream', 'If-Match': tag } } },
		undelete: (commit) => ({
			path, init: { method: 'POST', body: JSON.stringify({ undelete: commit }), headers: { 'Content-Type': 'application/json', 'If-None-Match': '*' } }
		}),
		forget: forget && (() => forget(target))
	});
}

/**
 * 고른 애셋을 커밋 하나로 지운다. 하나라도 쓰는 곳이 있거나 그 사이 바뀌었으면 서버가 모두 남기고 까닭을 알려 준다. 돌려주는 것은 화면이 다시 골라 둘
 * 애셋이다. 바뀐 것이 있어 다시 보아야 하면 비어 있고, 아니면 쓰는 것만 뺀다.
 */
export async function removeAssets<Picked extends { id: string; title: string; tag: string }>(api: string, assets: readonly Picked[]): Promise<Picked[]> {
	const call = (body: object): Call => ({ path: 'removals', init: { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } } });
	const only = assets.length === 1 ? `「${assets[0].title}」` : null;
	const refused = await erase({
		// 고른 차례가 달라도 같은 것을 지우면 알림과 「최근 삭제」의 한 자리를 쓴다.
		api, kind: '애셋', keys: assets.map(({ id }) => keyOf({ api, target: { item: id } })).sort(),
		label: only ?? `애셋 ${assets.length}개`, object: only ? `${only} 애셋을` : `애셋 ${assets.length}개를`,
		listed: removedNames('애셋', assets.map(({ title }) => title), '개'),
		erase: call({ remove: assets.map(({ id, tag }) => ({ id, tag })) }), undelete: (commit) => call({ undelete: commit })
	});
	if (!refused?.same) return [];
	const read = v.safeParse(inUse, refused.raw);
	return assets.filter(({ id }) => !(read.success && read.output.used.some((entry) => entry.id === id)));
}

/** 확인 창 없이 목록에서 먼저 뺀다. 화면이 모르는 사용처(덱, 요청)가 있으면 서버가 거절하고 어디인지 알려 준다. 거절했으면 그 답을 돌려준다. */
async function erase(work: Work): Promise<Refused | null> {
	const { api, kind, keys, label, object } = work;
	if (keys.some((key) => hidden.has(key))) return null;
	const id = keys.join('\n');
	const notice = 'library-removal:' + id;
	const unknown = '삭제했는지 확인하지 못했습니다. 목록을 확인해 주세요.';
	for (const key of keys) hidden.set(key, { done: false });
	showWorking(notice, `${object} 삭제하는 중입니다.`);
	const { path, init } = work.erase;
	const result = await sendRemoval(
		{
			remove: (signal, headers) => fetch(api + '/' + path, { ...init, headers: { ...init.headers, ...headers }, cache: 'no-store', redirect: 'error', signal }),
			ask: (signal, search) => fetch(api + '/removals' + search, { cache: 'no-store', redirect: 'error', signal })
		},
		(raw) => {
			const read = v.safeParse(receipt, raw);
			return read.success ? read.output : null;
		}
	);
	const reload = lists.get(api);
	if (!result.ok) {
		// 지웠는지 모르면 새 목록을 받을 때까지 감춰 둔다. 이미 없는 자료를 다시 고르게 하지 않는다.
		if (!result.sure) for (const key of keys) hidden.set(key, { done: true });
		await reload?.();
		if (result.sure) for (const key of keys) hidden.delete(key);
		hideResult(notice);
		showFailure(`${label}: ${errorMessage(result.raw, unknown)}`, () => check(work), '목록 확인', 'library-failure:' + id);
		return result;
	}
	const recall = work.forget?.();
	for (const key of keys) hidden.set(key, { done: true });
	const kept = kind === '묶음' ? ' 안에 든 참고는 그대로 있습니다.' : recall ? ' 이 화면을 떠나기 전에 되돌리면 저장하지 않은 평가도 돌아옵니다.' : '';
	const listed = `${workspaceOf(api) ?? '라이브'} · ${work.listed}`;
	showResult(`${object} 삭제했습니다.${kept}`, {
		id: notice, action: { label: '되돌리기', run: rememberRemoval(notice, listed, () => { hideResult(notice); void restore(work, result.value.commit, recall); }) }
	});
	await reload?.();
	return null;
}

async function restore(work: Work, commit: string, recall?: () => void): Promise<void> {
	const { api, keys, label, object } = work;
	const id = keys.join('\n');
	const notice = 'library-restore:' + id;
	showWorking(notice, `${object} 되돌리는 중입니다.`);
	const message = await undo(api, work.undelete(commit), '되돌렸는지 확인하지 못했습니다. 목록을 확인해 주세요.');
	for (const key of keys) hidden.delete(key);
	await lists.get(api)?.();
	if (message === null) {
		recall?.();
		return showResult(`${object} 되돌렸습니다.`, { id: notice });
	}
	hideResult(notice);
	showFailure(`${label}: ${message}`, () => void restore(work, commit, recall), undefined, 'library-failure:' + id);
}
