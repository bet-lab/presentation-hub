/**
 * 도착한 답 가운데 이 브라우저에서 아직 보지 않은 것. 허브의 모든 화면이 사이드바에 그 수를 보인다.
 * 요청 목록을 듣는 화면(요청, 참고·애셋·테마, 편집기)에서는 그 목록을 함께 쓴다. 나머지 화면에서만 따로 읽으며, 알림 연결은 늘리지 않는다.
 */
import type { Attachment } from 'svelte/attachments';
import { SvelteMap } from 'svelte/reactivity';
import { readList, type RequestRow } from './response.client.ts';

/** 파일마다 본 답의 태그 앞부분을 적는다. 다시 연 요청에 새 답이 오면 태그가 달라 다시 새 답이 된다. */
type Seen = Readonly<Record<string, string>>;

/** 화면의 본문이 먼저 읽도록 처음 한 번을 미룬다. */
const FIRST = 1_000;
/** 답을 기다리는 요청이 있고 탭이 보이는 동안에만 이 간격으로 다시 읽는다. */
const AGAIN = 30_000;

const lists = new SvelteMap<string, readonly RequestRow[]>();
const marks = new SvelteMap<string, Seen>();
/** 공간마다 요청 목록을 듣고 있는 부품의 수. 화면에 그리지 않는다. */
const readers: Record<string, number> = {};
const scope = (workspace: string | null) => workspace ?? '';
const storageKey = (workspace: string | null) => 'ph-replies:' + scope(workspace);
const mark = ({ etag }: RequestRow) => etag.slice(1, 17);
const answered = ({ request }: RequestRow) => request?.status === 'done';

function parse(text: string | null): Seen | null {
	try {
		const raw: unknown = text === null ? null : JSON.parse(text);
		if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
		return Object.fromEntries(Object.entries(raw).flatMap(([file, value]) => typeof value === 'string' ? [[file, value]] : []));
	} catch {
		return null;
	}
}

/** 저장소를 막은 브라우저에서는 이 화면을 닫을 때까지만 기억한다. */
function remembered(workspace: string | null) {
	try {
		return parse(localStorage.getItem(storageKey(workspace))) ?? marks.get(scope(workspace)) ?? null;
	} catch {
		return marks.get(scope(workspace)) ?? null;
	}
}

function remember(workspace: string | null, seen: Seen) {
	marks.set(scope(workspace), seen);
	try {
		localStorage.setItem(storageKey(workspace), JSON.stringify(seen));
	} catch {
		// 적지 못해도 이 화면에서는 본 것으로 센다.
	}
}

/** 기록이 없는 브라우저에서는 그때까지의 답을 모두 본 것으로 친다. 예전 답이 한꺼번에 새 답으로 보이지 않는다. */
export function listed(workspace: string | null, rows: readonly RequestRow[]) {
	const seen = remembered(workspace);
	if (seen) marks.set(scope(workspace), seen);
	else remember(workspace, Object.fromEntries(rows.filter(answered).map((row) => [row.file, mark(row)])));
	lists.set(scope(workspace), rows);
}

/** 없어진 요청의 기록은 새로 적을 때 함께 걷는다. */
export function see(row: RequestRow) {
	const seen = remembered(row.workspace) ?? {};
	if (!answered(row) || seen[row.file] === mark(row)) return;
	const rows = lists.get(scope(row.workspace)) ?? [];
	const kept = Object.entries(seen).filter(([file]) => rows.some((entry) => entry.file === file));
	remember(row.workspace, { ...Object.fromEntries(kept), [row.file]: mark(row) });
}

export const unseen = (rows: readonly RequestRow[]) =>
	rows.filter((row) => answered(row) && marks.get(scope(row.workspace))?.[row.file] !== mark(row));

export const newReplies = (workspace: string | null) => unseen(lists.get(scope(workspace)) ?? []).length;

/** 요청 목록을 듣는 동안에는 따로 읽지 않는다. */
export function follow(workspace: string | null) {
	const key = scope(workspace);
	readers[key] = (readers[key] ?? 0) + 1;
	return () => { readers[key] -= 1; };
}

/** root는 허브의 첫 주소다. 뒤에 `/`가 붙는다. */
export function checkReplies(workspace: string | null, root: string) {
	const url = root + 'api' + (workspace === null ? '' : '/w/' + encodeURIComponent(workspace)) + '/requests';
	const over = new AbortController();
	const { signal } = over;
	let reading = false;
	const known = () => lists.get(scope(workspace)) ?? [];
	async function check() {
		if (reading || document.hidden || readers[scope(workspace)]) return;
		reading = true;
		try {
			const response = await fetch(url, { cache: 'no-store', redirect: 'error', signal });
			const list = response.ok ? await readList(response, workspace, known()) : null;
			if (list && !signal.aborted) listed(workspace, list.requests);
		} catch {
			// 다음 차례에 다시 읽는다. 답의 수는 화면의 본문이 아니라 실패를 알리지 않는다.
		} finally {
			reading = false;
		}
	}
	const first = setTimeout(check, FIRST);
	const again = setInterval(() => {
		if (known().some(({ request }) => request && request.status !== 'done')) void check();
	}, AGAIN);
	// 다른 창에서 일을 시키고 돌아오면 바로 읽는다.
	document.addEventListener('visibilitychange', check, { signal });
	window.addEventListener('focus', check, { signal });
	window.addEventListener('storage', ({ key, newValue }) => {
		const seen = key === storageKey(workspace) ? parse(newValue) : null;
		if (seen) marks.set(scope(workspace), seen);
	}, { signal });
	return () => {
		over.abort();
		clearTimeout(first);
		clearInterval(again);
	};
}

/** 틀의 레이아웃이 쓴다. 작업 공간을 바꾸면 그 공간의 답을 센다. */
export function watchReplies(workspace: () => string | null, root: string) {
	$effect(() => checkReplies(workspace(), root));
	return { get count() { return newReplies(workspace()); } };
}

/** 답이 화면에 실제로 보이면 본 것이다. 접힌 아래쪽이나 가려진 탭에 그려진 것만으로는 치지 않는다. */
export function seen(row: RequestRow): Attachment<Element> {
	return (element) => {
		const watch = new IntersectionObserver((entries) => {
			if (entries.some(({ isIntersecting }) => isIntersecting)) see(row);
		});
		watch.observe(element);
		return () => watch.disconnect();
	};
}
