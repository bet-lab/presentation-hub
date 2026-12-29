/** 요청 거두기와 되돌리기. 요청 화면을 떠나도 서버의 답과 알림이 이어지도록 목록보다 오래 산다. */
import { SvelteMap } from 'svelte/reactivity';
import * as v from 'valibot';
import { showFailure } from '$hub-ui/parts/failure-toast.ts';
import { hideResult, showResult, showWorking } from '$hub-ui/parts/result-toast.ts';
import { problem, requestUrl, type RequestRow } from './response.client.ts';

/** refresh는 떠 있는 목록을 다시 읽고, open은 어느 화면에서든 이 요청을 연다. */
type Screen = { base: string; refresh(): Promise<void>; open(): void };
type Hidden = { workspace: string | null; done: boolean };

/** 목록에서 뺀 요청이다. 거두는 중이거나, 거둔 뒤 새 목록을 아직 받지 못했다. 태그가 달라진 요청은 숨기지 않는다. */
const hidden = new SvelteMap<string, Hidden>();
const keyOf = ({ workspace, file, etag }: RequestRow) => [workspace ?? '', file, etag].join(' ');
const removed = v.object({ commit: v.pipe(v.string(), v.regex(/^[0-9a-f]{40,64}$/)) });
const UNDO = 'X-Hub-Request-Undo';
const KEEP_MS = 20_000;

export const isWithdrawn = (row: RequestRow) => hidden.has(keyOf(row));

/** 새 목록에 없으면 더 숨길 것이 없다. 다른 곳에서 같은 파일을 되살리면 다시 보인다. */
export function settle(workspace: string | null, rows: readonly RequestRow[]) {
	for (const [key, entry] of hidden) {
		if (entry.done && entry.workspace === workspace && !rows.some((row) => keyOf(row) === key)) hidden.delete(key);
	}
}

/** 알림에 적을 요청의 첫 줄이다. */
function nameOf({ request }: RequestRow) {
	const [first = ''] = (request?.text ?? '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
	const letters = [...first];
	return '「' + (letters.length > 24 ? letters.slice(0, 24).join('') + '…' : first) + '」';
}

/** 답을 받지 못했거나 서버가 결과를 모르면 확인하지 못했다고 알린다. */
async function send(url: string, init: RequestInit, unknown: string) {
	try {
		const response = await fetch(url, { ...init, cache: 'no-store', redirect: 'error' });
		if (response.ok) return { ok: true as const, body: await response.json().catch(() => null), watch: response.headers.get(UNDO) === 'open' };
		const failed = await problem(response, true);
		return { ok: false as const, message: failed.unknown ? unknown : failed.message };
	} catch {
		return { ok: false as const, message: unknown };
	}
}

/** 알림이 멈춰 있거나 복원·재시도 중이어도 발표 창이 이 요청을 잊지 않게 한다. 파일은 쓰지 않는다. */
function watchUndo(url: string, commit: string) {
	const sendNotice = async (state: 'open' | 'closed') => {
		const response = await fetch(url, {
			method: 'POST', cache: 'no-store', redirect: 'error', keepalive: state === 'closed',
			headers: { 'Content-Type': 'application/json', 'If-None-Match': '*', [UNDO]: state },
			body: JSON.stringify({ toast: commit }), signal: AbortSignal.timeout(KEEP_MS)
		}).catch(() => null);
		// 다른 창에서 되살렸거나 다시 지워 앞 알림이 끝났다.
		if (response?.status === 410) clearInterval(timer);
	};
	const timer = setInterval(() => void sendNotice('open'), KEEP_MS);
	return (restored: boolean) => {
		clearInterval(timer);
		if (!restored) void sendNotice('closed');
	};
}

/** 확인 창 없이 목록에서 먼저 뺀다. 화면이 본 판의 태그를 보내, 그 사이 에이전트가 시작하거나 답한 요청은 서버가 지우지 않는다. */
export async function withdraw(row: RequestRow, screen: Screen): Promise<void> {
	const { workspace, deck, id, etag } = row;
	const key = keyOf(row);
	if (!id || hidden.has(key)) return;
	const name = nameOf(row);
	const notice = 'request-withdrawal:' + key;
	hidden.set(key, { workspace, done: false });
	showWorking(notice, name + ' 요청을 삭제하는 중입니다.');
	const unknown = '요청을 삭제했는지 확인하지 못했습니다. 요청 목록을 확인해 주세요.';
	// 본문이 없어도 형식을 적는다. SvelteKit은 형식 없는 DELETE를 폼 전송으로 보고 거절한다.
	const url = requestUrl(screen.base, workspace, { deck, id });
	const result = await send(url, {
		method: 'DELETE', headers: { 'Content-Type': 'application/octet-stream', 'If-Match': etag, ...(deck !== null && { [UNDO]: 'watch' }) }
	}, unknown);
	const done = result.ok ? v.safeParse(removed, result.body) : null;
	if (!done?.success) {
		// 결과를 모르는 실패도 있다. 목록을 먼저 읽어, 실제로 거둔 요청을 되살려 보이지 않는다.
		await screen.refresh();
		hidden.delete(key);
		hideResult(notice);
		showFailure(`${name}: ${result.ok ? unknown : result.message}`, screen.open, '요청 보기', 'request-failure:' + key);
		return;
	}
	hidden.set(key, { workspace, done: true });
	const commit = done.output.commit;
	const finish = result.ok && result.watch ? watchUndo(url, commit) : undefined;
	const restoring = 'request-restore:' + key;
	let saving = false;
	const closed = () => { if (!saving) finish?.(false); };
	const run = async () => {
		if (saving) return;
		saving = true;
		showWorking(restoring, name + ' 요청을 되돌리는 중입니다.');
		const restored = await send(url, {
			method: 'POST', body: JSON.stringify({ undelete: commit }), headers: { 'Content-Type': 'application/json', 'If-None-Match': '*' }
		}, '요청을 되돌렸는지 확인하지 못했습니다. 요청 목록을 확인해 주세요.');
		if (restored.ok) finish?.(true);
		hidden.delete(key);
		await screen.refresh();
		saving = false;
		if (restored.ok) showResult(name + ' 요청을 되돌렸습니다.', { id: restoring });
		else {
			hideResult(restoring);
			showFailure(`${name}: ${restored.message}`, run, '다시 시도', 'request-failure:' + key, closed);
		}
	};
	showResult(name + ' 요청을 삭제했습니다.', {
		id: notice, closed, action: { label: '되돌리기', run }
	});
	await screen.refresh();
}
