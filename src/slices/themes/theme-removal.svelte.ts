/** 삭제가 끝나기 전에 다른 테마로 옮겨도 알림과 최근 삭제에서 원래 테마를 되돌린다. */
import * as v from 'valibot';
import { showFailure } from '$hub-ui/parts/failure-toast.ts';
import { rememberRemoval } from '$hub-ui/parts/recent-removals.svelte.ts';
import { hideResult, showResult, showWorking } from '$hub-ui/parts/result-toast.ts';
import { sendRemoval } from '$hub-ui/parts/send-removal.ts';
import type { ThemeMeta } from './theme.wire.ts';

const receipt = v.object({ commit: v.pipe(v.string(), v.regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/)) });
function message(raw: unknown, fallback: string) {
	const read = v.safeParse(v.object({ message: v.string() }), raw);
	return read.success ? read.output.message : fallback;
}

export async function removeTheme(
	api: string, workspace: string | null, theme: ThemeMeta, tag: string, refresh: () => Promise<void>
) {
	const url = api + '/' + encodeURIComponent(theme.id);
	const notice = 'theme-removal:' + url;
	const name = '「' + theme.name + '」 테마를';
	showWorking(notice, name + ' 삭제하는 중입니다.');
	const result = await sendRemoval({
		remove: (signal, headers) => fetch(url, { method: 'DELETE', signal, headers: { ...headers, 'Content-Type': 'application/octet-stream', 'If-Match': tag }, redirect: 'error' }),
		ask: (signal, query) => fetch(url + query, { signal, cache: 'no-store', redirect: 'error' })
	}, (raw) => {
		const read = v.safeParse(receipt, raw);
		return read.success ? read.output.commit : null;
	});
	if (!result.ok) {
		hideResult(notice);
		showFailure(message(result.raw, '삭제했는지 확인하지 못했습니다. 목록을 확인해 주세요.'), refresh, '목록 확인', notice + ':failed');
	} else {
		const listed = (workspace ?? '라이브') + ' · 테마 · ' + theme.name;
		const run = rememberRemoval(notice, listed, () => {
			hideResult(notice);
			void restore(url, name, result.value, refresh);
		});
		showResult(name + ' 삭제했습니다.', { id: notice, action: { label: '되돌리기', run } });
	}
	await refresh();
}

async function restore(url: string, name: string, commit: string, refresh: () => Promise<void>) {
	const id = 'theme-restore:' + commit;
	showWorking(id, name + ' 되돌리는 중입니다.');
	const response = await fetch(url, {
		method: 'POST', headers: { 'Content-Type': 'application/json', 'If-None-Match': '*' }, body: JSON.stringify({ undelete: commit }),
		signal: AbortSignal.timeout(5 * 60_000), redirect: 'error'
	}).catch(() => null);
	if (response?.ok) showResult(name + ' 되돌렸습니다.', { id });
	else {
		hideResult(id);
		const reason = message(await response?.json().catch(() => null), '되돌렸는지 확인하지 못했습니다. 목록을 확인해 주세요.');
		showFailure(reason, () => void restore(url, name, commit, refresh), undefined, id + ':failed');
	}
	await refresh();
}
