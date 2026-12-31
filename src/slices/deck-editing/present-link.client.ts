// 슬라이드 쇼는 누른 순간의 편집본을, 발표 준비는 고른 판을 새 탭에서 연다.
import { ALL_SKIPPED, EMPTY_RUN, originalStops, outputDeck, runAddressOf } from './output.client.ts';
import { resolve } from '$app/paths';
import type { EditorActions, EditorView } from './editor.client.ts';
import type { DeckJson } from './format.wire.ts';
import { SaveTag } from './save-state.values.ts';
import { segmentRows } from './segment-list.client.ts';
import { READ_MS, readNow } from './segment-send.client.ts';

/** 덱에 새로 넣은 영상까지 보내는 시간이다. 넘으면 탭을 닫고 알린다. */
const WAIT_MS = 60_000;
/** 저장이 끝났는지 이만큼마다 본다. */
const LOOK_MS = 1000;

// 창에서 쓰는 면만 적는다. 실제 Window가 그대로 들어가고, 시험은 이 모양의 가짜를 쓴다.
type Tab = Pick<Window, 'closed' | 'document' | 'close'> & {
	opener: unknown; location: Pick<Location, 'replace' | 'href' | 'pathname' | 'search' | 'hash'>; history: Pick<History, 'replaceState'>;
};
type Shown = Pick<EditorView, 'deck' | 'generation' | 'target' | 'peek' | 'savedTag' | 'workspace'>;
type Place = Pick<Shown, 'deck' | 'generation' | 'target'>;
export type SavedSource = { deck: DeckJson; tag: string; workspace?: string };
export const UNCONFIRMED = '저장본을 확인할 수 없습니다. 연결을 확인한 뒤 다시 시도하세요.';
export const CHANGED_SOURCE = '저장본이 바뀌었습니다. 내용을 다시 확인하세요.';
export const OUTSIDE_CHANGE = '덱 파일과 저장본이 다릅니다. 허브 밖의 변경을 저장하거나 되돌린 뒤 다시 확인하세요.';
export const MISSING_PLACE = '저장본에 현재 장면이 없습니다. 처음부터 시작하세요.';

export function presentationCount(deck: DeckJson) {
	const excluded = deck.segments.filter((row) => row.skip).length;
	return excluded ? `발표 ${deck.segments.length - excluded}장 · ${excluded}장 제외` : '';
}

/** 발표자 보기의 HEAD는 그림이나 카드를 만들지 않고, 실제 발표 파일과 저장본이 일치할 때만 태그를 준다. */
async function verifySavedSource({ deck: { id }, workspace, tag }: SavedSource, signal: AbortSignal, request = fetch) {
	const url = workspace === undefined ? resolve('/decks/[id]/presenter?source=saved', { id }) :
		resolve('/w/[name]/decks/[id]/presenter?source=saved', { name: workspace, id });
	try {
		const response = await request(url, { method: 'HEAD', cache: 'no-store', redirect: 'error', signal });
		if (signal.aborted) return UNCONFIRMED;
		if (response.status === 409) return OUTSIDE_CHANGE;
		const current = SaveTag.parse(response.headers.get('x-presenter-tag'));
		if (!response.ok || !current) return UNCONFIRMED;
		return current.text === tag ? null : CHANGED_SOURCE;
	} catch {
		return UNCONFIRMED;
	}
}

/** 편집기의 저장을 재촉하거나 충돌을 풀지 않고, 읽기 전용 덱도 원문과 태그를 한 응답에서 확인한다. */
export async function readSavedSource({ deck: { id }, workspace, generation }: Shown, signal: AbortSignal, request = fetch, expectedTag?: string): Promise<SavedSource | string> {
	const limit = AbortSignal.any([signal, AbortSignal.timeout(READ_MS)]);
	const result = await readNow({ id, workspace }, generation.sceneMetas, limit, request);
	if (limit.aborted || typeof result === 'string') return UNCONFIRMED;
	if (expectedTag && result.tag !== expectedTag) return CHANGED_SOURCE;
	if (!result.deck.segments.length) return '저장본에 슬라이드가 없습니다.';
	if (!outputDeck(result.deck).segments.length) return ALL_SKIPPED;
	const source = { deck: result.deck, tag: result.tag, workspace };
	return await verifySavedSource(source, limit, request) ?? source;
}

/** 보던 자리의 정지 자리 번호. 두 멈춤점 사이면 앞의 멈춤점이고, 들어오는 전환이면 그 구간의 도착이다. */
export function stopAt(view: Place) {
	return presentPlace(view)?.at ?? 0;
}

// 제외한 장에서 시작하는 편집기와 슬라이드 보기 모두 파일 순서로 찾는다.
export function startFrom(rows: readonly { skip?: true }[], index: number) {
	if (!rows[index]?.skip) return index;
	const next = rows.findIndex((row, at) => at > index && !row.skip);
	return next < 0 ? rows.findIndex((row) => !row.skip) : next;
}

export function startGuidance(index: number, start: number, title: string) {
	const reason = start > index ? '현재 슬라이드는 제외되어 다음' : '뒤에 발표할 슬라이드가 없어 첫';
	return `${reason} 슬라이드 「${title}」부터 시작합니다.`;
}

/** 구간을 옮기거나 앞에 멈춤점을 넣었어도 원래 구간과 시각을 찾고, 저장본에 없으면 다른 장면으로 대신하지 않는다. */
export function presentPlace({ deck, generation, target }: Place, saved?: DeckJson, run?: string) {
	const source = saved ?? deck;
	const { rows } = segmentRows({ deck: outputDeck(source, run), generation });
	const index = source.segments.findIndex((row) => row.id === target?.segment);
	if (!run && source.segments[index]?.skip) {
		const to = startFrom(source.segments, index);
		const start = rows.find((row) => row.id === source.segments[to]?.id);
		if (!start) return null;
		return {
			at: start.first, slide: start.index + 1, slides: rows.length, scene: 1, scenes: start.segment.beats.length + 1,
			guidance: startGuidance(index, to, start.title)
		};
	}
	const row = rows.find(({ id }) => id === target?.segment);
	if (!row || !target) return null;
	const { first, segment: { beats } } = row;
	let beat = 0;
	if ('progress' in target) beat = beats.filter(({ at }) => at <= target.progress).length;
	else if ('beat' in target && target.beat > 0) {
		if (saved) {
			const point = deck.segments.find(({ id }) => id === target.segment)?.beats[target.beat - 1];
			beat = beats.findIndex(({ at }) => at === point?.at) + 1;
			if (!beat) return null;
		} else beat = Math.min(target.beat, beats.length);
	}
	return { at: first + beat, slide: row.index + 1, slides: rows.length, scene: beat + 1, scenes: beats.length + 1 };
}

/** 발표 문서는 토큰이 있어야 자리를 읽는다. 연 창끼리 이어지지 않게 열 때마다 새로 짓는다. */
export function presentUrl(id: string, workspace: string | undefined, at: number, source?: { copy: string } | { tag: string }, run?: string, loop?: number) {
	const token = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
	const query = !source ? '' : 'copy' in source ? `?copy=${source.copy}` as const : `?saved=${source.tag.slice(1, -1)}` as const;
	const hash = `${query}#s=${token}&at=${at}` as const;
	const path = workspace === undefined ? resolve(`/decks/[id]/present${hash}`, { id }) :
		resolve(`/w/[name]/decks/[id]/present${hash}`, { name: workspace, id });
	const url = new URL(path, location.href);
	if (run !== undefined) url.searchParams.set('run', run);
	if (loop !== undefined) url.searchParams.set('loop', String(loop));
	return url.href;
}

/**
 * 준비창을 거치지 않은 슬라이드 쇼는 저장한 덱이면 바로 연다. 서버의 답이 필요할 때는 누른 그때 탭을 열어 둔다.
 * 저장본은 준비창에서 확인한 판을 다시 대조하고, 편집본은 누른 때의 덱과 새 매체를 발표 사본으로 보낸다.
 */
export async function openPresent(
	{ current, presentCopy, notify }: { current(): Shown } & Pick<EditorActions, 'presentCopy' | 'notify'>, from: 'here' | 'start',
	open: (url: string, target: string, features?: string) => Tab | null = (...request) => window.open(...request),
	prepared?: { run?: string; loop?: number; source: SavedSource | 'working'; signal: AbortSignal; request?: typeof fetch }
) {
	if (prepared?.signal.aborted) return;
	const view = current();
	const { deck, peek, savedTag } = view;
	if (peek) return notify('이력을 보고 있어 발표를 열지 않았습니다. 지금 덱으로 돌아온 뒤 다시 여세요.');
	const saved = prepared && prepared.source !== 'working' ? prepared.source : undefined;
	if (saved && (saved.workspace !== view.workspace || saved.deck.id !== deck.id)) return notify(UNCONFIRMED);
	if (saved && !saved.deck.segments.length) return notify('저장본에 슬라이드가 없습니다.');
	if (!saved && !deck.segments.length) return notify('슬라이드가 없어 발표를 열지 않았습니다.');
	const source = saved?.deck ?? deck;
	const run = prepared?.run;
	const output = outputDeck(source, run);
	if (!output.segments.length) return notify(run ? EMPTY_RUN : ALL_SKIPPED);
	const warning = run && runAddressOf(source, output).warning;
	if (warning) return notify(warning);
	if (prepared?.source === 'working' && savedTag) return notify('편집본이 저장됐습니다. 저장본을 다시 확인하세요.');
	const shown = from === 'start' ? 0 : saved || run ? presentPlace(view, saved?.deck, run)?.at : stopAt(view);
	if (shown === undefined) return notify(MISSING_PLACE);
	const at = output === source ? shown : originalStops(source, output)[shown];
	if (!prepared && savedTag) {
		open(presentUrl(deck.id, view.workspace, at), '_blank', 'noopener');
		return true;
	}
	const tab = open('', '_blank');
	if (!tab) return notify('브라우저가 새 탭을 막아 발표를 열지 못했습니다. 이 주소의 팝업을 허용해 주세요.');
	tab.opener = null;
	const page = tab.document;
	wait(page);
	// 답이 오기 전에 사용자가 닫았거나 다른 곳으로 옮긴 탭은 건드리지 않는다.
	const waiting = () => {
		try { return !tab.closed && tab.document === page; } catch { return false; }
	};
	const cancel = () => { if (waiting()) tab.close(); };
	prepared?.signal.addEventListener('abort', cancel, { once: true });
	try {
		if (prepared && saved) {
			const limit = AbortSignal.any([prepared.signal, AbortSignal.timeout(READ_MS)]);
			const issue = await verifySavedSource(saved, limit, prepared.request);
			if (prepared.signal.aborted || !waiting()) return;
			if (issue) {
				cancel();
				return notify(issue);
			}
			tab.location.replace(presentUrl(deck.id, view.workspace, at, saved, run, prepared.loop));
		} else {
			const limit = AbortSignal.timeout(WAIT_MS);
			const result = await presentCopy(prepared ? AbortSignal.any([limit, prepared.signal]) : limit);
			if (prepared?.signal.aborted || !waiting()) return;
			if (!result.ok) {
				cancel();
				return notify(result.message);
			}
			tab.location.replace(presentUrl(deck.id, view.workspace, at, result, run, prepared?.loop));
			releaseCopy(tab, result.copy, () => current().savedTag !== null);
		}
		return true;
	} catch {
		if (!prepared?.signal.aborted && waiting()) {
			cancel();
			notify('발표를 열지 못했습니다. 연결을 확인한 뒤 다시 시도하세요.');
		}
	} finally {
		prepared?.signal.removeEventListener('abort', cancel);
	}
}

/**
 * 편집이 모두 저장되면 발표 탭의 주소에서 사본을 뗀다. 화면은 그대로이고, 다음 새로고침부터 저장된 덱을 연다. 저장이 끝났는지는 이
 * 편집기만 안다. 다른 탭의 저장은 이 편집이 저장된 것이 아니다. 문서가 이미 받은 발표자 보기의 주소에는 사본이 남아 두 화면이 어긋나지
 * 않는다. 저장하기 전에 편집기를 닫으면 사본이 그대로 남는다.
 */
function releaseCopy(tab: Tab, copy: string, saved: () => boolean) {
	const timer = setInterval(() => {
		try {
			// 문서가 오기 전에는 아직 빈 탭의 주소다
			if (!tab.closed && (!saved() || tab.location.href === 'about:blank')) return;
			const { pathname, search, hash } = tab.location;
			const params = new URLSearchParams(search);
			if (!tab.closed && params.get('copy') === copy) {
				params.delete('copy');
				tab.history.replaceState(null, '', pathname + (params.size ? '?' + params : '') + hash);
			}
		} catch {
			// 그 탭에서 다른 사이트로 옮겨 갔다
		}
		clearInterval(timer);
	}, LOOK_MS);
}

function wait(page: Document) {
	const message = page.createElement('p');
	message.role = 'status';
	message.textContent = '발표를 여는 중입니다.';
	page.title = '발표 준비';
	page.documentElement.lang = 'ko';
	page.documentElement.style.colorScheme = 'dark';
	page.body.style.cssText = 'display: grid; place-items: center; height: 100vh; margin: 0; font: 1rem system-ui';
	page.body.append(message);
}
