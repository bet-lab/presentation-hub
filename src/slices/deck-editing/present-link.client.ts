// 편집하던 덱을 새 탭에서 발표한다. 저장이 끝나지 않았으면 누른 순간의 덱을 서버에 적고 그 사본으로 연다.
import { resolve } from '$app/paths';
import type { EditorActions, EditorView } from './editor.client.ts';
import { segmentRows } from './segment-list.client.ts';

/** 덱에 새로 넣은 영상까지 보내는 시간이다. 넘으면 탭을 닫고 알린다. */
const WAIT_MS = 60_000;
/** 저장이 끝났는지 이만큼마다 본다. */
const LOOK_MS = 1000;

// 창에서 쓰는 면만 적는다. 실제 Window가 그대로 들어가고, 시험은 이 모양의 가짜를 쓴다.
type Tab = Pick<Window, 'closed' | 'document' | 'close'> & {
	opener: unknown; location: Pick<Location, 'replace' | 'href' | 'pathname' | 'search' | 'hash'>; history: Pick<History, 'replaceState'>;
};
type Shown = Pick<EditorView, 'deck' | 'generation' | 'target' | 'peek' | 'savedTag' | 'workspace'>;

/** 보던 자리의 정지 자리 번호. 두 멈춤점 사이면 앞의 멈춤점이고, 들어오는 전환이면 그 구간의 도착이다. */
export function stopAt({ deck, generation, target }: Pick<Shown, 'deck' | 'generation' | 'target'>) {
	const row = segmentRows({ deck, generation }).rows.find(({ id }) => id === target?.segment);
	if (!row || !target) return 0;
	const { first, segment: { beats } } = row;
	if ('beat' in target) return first + Math.min(target.beat, beats.length);
	return 'progress' in target ? first + beats.filter(({ at }) => at <= target.progress).length : first;
}

/** 발표 문서는 토큰이 있어야 자리를 읽는다. 연 창끼리 이어지지 않게 열 때마다 새로 짓는다. */
export function presentUrl(id: string, workspace: string | undefined, at: number, copy?: string) {
	const token = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
	const hash = `${copy === undefined ? '' : `?copy=${copy}` as const}#s=${token}&at=${at}` as const;
	const path = workspace === undefined ? resolve(`/decks/[id]/present${hash}`, { id }) :
		resolve(`/w/[name]/decks/[id]/present${hash}`, { name: workspace, id });
	return new URL(path, location.href).href;
}

/**
 * 저장한 덱이면 바로 연다. 답을 기다린 뒤에 여는 창은 브라우저가 막으므로, 저장하지 않은 편집이 있으면 누른 그때 빈 탭을 열어 두고
 * 덱을 적은 뒤 그 탭을 발표로 보낸다. 그사이 더 고친 것은 이 발표에 들지 않는다. 편집이 모두 저장되면 새로고침이 저장된 덱을 연다.
 */
export async function openPresent(
	{ current, presentCopy, notify }: { current(): Shown } & Pick<EditorActions, 'presentCopy' | 'notify'>, from: 'here' | 'start',
	open: (url: string, target: string, features?: string) => Tab | null = (...request) => window.open(...request)
) {
	const view = current();
	const { deck, peek, savedTag } = view;
	if (peek) return notify('이력을 보고 있어 발표를 열지 않았습니다. 지금 덱으로 돌아온 뒤 다시 여세요.');
	if (!deck.segments.length) return notify('슬라이드가 없어 발표를 열지 않았습니다.');
	const at = from === 'start' ? 0 : stopAt(view);
	if (savedTag) {
		open(presentUrl(deck.id, view.workspace, at), '_blank', 'noopener');
		return;
	}
	const tab = open('', '_blank');
	if (!tab) return notify('브라우저가 새 탭을 막아 발표를 열지 못했습니다. 이 주소의 팝업을 허용해 주세요.');
	tab.opener = null;
	wait(tab.document);
	const result = await presentCopy(AbortSignal.timeout(WAIT_MS));
	if (tab.closed) return;
	if (!result.ok) {
		tab.close();
		return notify(result.message);
	}
	tab.location.replace(presentUrl(deck.id, view.workspace, at, result.copy));
	releaseCopy(tab, result.copy, () => current().savedTag !== null);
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
			if (!tab.closed && search === '?copy=' + copy) tab.history.replaceState(null, '', pathname + hash);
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
