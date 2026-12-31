import { createHash } from 'node:crypto';
import type { OpenDeckJson } from './deck.wire.ts';
import type { DeckJson } from './format.wire.ts';

type Projection = {
	forOutput(opened: OpenDeckJson, run?: string): OpenDeckJson;
	outputDeck(deck: DeckJson, run?: string): DeckJson;
	runCount(deck: DeckJson, run: string): string;
	missing: string;
	empty: string;
};

export const runPage = (id: string, workspace?: string) =>
	(workspace ? '/w/' + encodeURIComponent(workspace) : '') + '/decks/' + encodeURIComponent(id);

/** 라이브 목록과 대조하는 입력 판만 전체 덱에서 받는다. 화면 서명과 그림은 선택한 구성의 것이다. */
export async function runInput<T extends { input?: string }>(source: T, all: () => Promise<T>, address: RunAddress) {
	if (!address.run || !source.input) return source;
	return { ...source, input: (await all()).input };
}

export type RunAddress = { run?: string; order?: string };
export function runAddress(query: URLSearchParams): RunAddress {
	return { run: query.get('run') ?? undefined, order: query.get('order') ?? undefined };
}

export function withRun(path: string, { run, order }: RunAddress) {
	if (run === undefined) return path;
	const params = new URLSearchParams({ run });
	if (order) params.set('order', order);
	return path + (path.includes('?') ? '&' : '?') + params;
}

const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

/** 목록에서 열면 form의 기본 주소로 ‘여기부터’의 해시를 지킨다. 지워진 주소만 새 발표로 시작한다. */
function choices(deck: DeckJson, page: string, message: string, { outputDeck, runCount }: Projection) {
	const full = outputDeck(deck).segments.length;
	const option = (id: string, name: string, count: string, disabled: boolean) =>
		'<button name="run" value="' + escape(id) + '"' + (disabled ? ' disabled' : '') + '><strong>' + escape(name) + '</strong><span>' + count + '</span></button>';
	const rows = [option('', '전체 슬라이드', '발표 ' + full + '장 · ' + (deck.segments.length - full) + '장 제외', !full),
		...(deck.runs ?? []).map(({ id, name }) => option(id, name, runCount(deck, id), !outputDeck(deck, id).segments.length))];
	return new Response(`<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
		<title>발표 구성</title><style>
		*{box-sizing:border-box}body{margin:0;display:grid;place-items:center;min-height:100dvh;background:#f6f7f9;color:#20242b;font:15px/1.55 system-ui;word-break:keep-all;overflow-wrap:anywhere}
		main{width:min(27rem,calc(100% - 2rem));background:white;border:1px solid #dedfe3;border-radius:14px;padding:24px;margin:16px 0}
		h1{font-size:21px;margin:0}p{margin:8px 0;color:#4b5362}form{display:grid;gap:9px;margin:20px 0 8px}
		button{font:inherit;color:inherit;text-align:left;padding:12px 16px;border:1px solid #d4d8de;border-radius:10px;background:white;cursor:pointer;overflow-wrap:anywhere}
		button:enabled:hover,button:focus-visible{background:#f2f6ff;border-color:#395fc4}button:disabled{cursor:default;color:#636975;background:#f6f7f9}
		span{display:block;color:#586171;font-size:13px}a{display:inline-flex;align-items:center;min-height:44px;color:#274da5}
		</style><main><h1>발표 구성</h1><p>${escape(deck.title)}</p>${message ? '<p role="alert">' + message + '</p>' : ''}
		<form${message ? ' action="' + escape(page) + '/present"' : ''}>${rows.join('')}</form><a href="${escape(page)}/edit">편집기에서 고치기</a></main></html>`,
	{ headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'" } });
}

type Source = { opened: OpenDeckJson; tag?: string };
type Scope = { contentRoot: string; page?: string; address?: RunAddress; text?: string };
type Selection = { original?: Source; source: Source; address: RunAddress; choice?: Response };
// 카드처럼 최근 판만 보관한다. 순서가 같으면 노트를 저장한 최신 원문으로 다시 연다.
const orders = new Map<string, { page: string; root: string; run: string; original: Source; source: Source }>();

export function selectRun(source: Source, project: Projection, scope: Scope, ask = false): Selection {
	const { contentRoot: root, page = '', address = {}, text: copyText } = scope;
	const { forOutput } = project;
	const { opened } = source;
	if (!opened.ok) return { source, address };
	const { deck } = opened;
	const { run, order } = address;
	const refuse = (message: string) => ({
		source: { opened: { ok: false as const, errors: [{ rule: 'deck-empty', path: '/runs', message }] } },
		address, choice: choices(deck, page, message, project)
	});
	if (ask && run === undefined && deck.runs?.length) return refuse('');
	if (run && !deck.runs?.some(row => row.id === run)) return refuse(project.missing);
	if (!run) return { source: { ...source, opened: forOutput(opened) }, address };
	const shown = forOutput(opened, run);
	const key = createHash('sha256').update(JSON.stringify([root, page, run, shown.ok && shown.sourceStops,
		shown.ok && shown.deck.segments.map(row => [row.id, row.beats.map(beat => beat.at)])])).digest('hex');
	if (order && key !== order) {
		const kept = copyText === undefined ? orders.get(order) : undefined;
		if (kept?.root === root && kept.page === page && kept.run === run) return { source: kept.source, original: kept.original, address };
		return refuse('이 발표의 순서가 바뀌었습니다. 다시 시작할 발표 구성을 고르세요.');
	}
	if (!shown.ok) return refuse(project.empty);
	const selected = { ...source, opened: shown };
	// 미저장 사본은 자체 주소로 다시 연다. 같은 순서의 저장본을 사본의 내용으로 덮지 않는다.
	if (copyText !== undefined) return { source: selected, address: { run, order: key } };
	orders.delete(key);
	orders.set(key, { root, page, run, source: selected, original: source });
	if (orders.size > 32) {
		const oldest = orders.keys().next().value;
		if (oldest !== undefined) orders.delete(oldest);
	}
	return { source: selected, address: { run, order: key } };
}
