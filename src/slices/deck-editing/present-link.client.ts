// 편집하던 덱을 새 탭에서 발표한다. 발표 문서는 저장한 판을 읽으므로 저장하지 않은 편집은 먼저 저장한다.
import { resolve } from '$app/paths';
import type { EditorActions, EditorView } from './editor.client.ts';
import { segmentRows } from './segment-list.client.ts';

// 창에서 쓰는 면만 적는다. 실제 Window가 그대로 들어가고, 시험은 이 모양의 가짜를 쓴다.
type Tab = Pick<Window, 'closed' | 'document' | 'close'> & { opener: unknown; location: Pick<Location, 'replace'> };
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
function presentUrl({ deck: { id }, workspace }: Shown, at: number) {
	const token = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
	const hash = `#s=${token}&at=${at}` as const;
	const path = workspace === undefined ? resolve(`/decks/[id]/present${hash}`, { id }) :
		resolve(`/w/[name]/decks/[id]/present${hash}`, { name: workspace, id });
	return new URL(path, location.href).href;
}

/**
 * 저장한 덱이면 바로 연다. 저장을 기다린 뒤에 여는 창은 브라우저가 막으므로, 저장하지 않은 편집이 있으면 누른 그때 빈 탭을 열어 두고
 * 저장이 끝난 뒤 그 탭을 발표로 보낸다.
 */
export async function openPresent(
	{ current, saved, notify }: { current(): Shown } & Pick<EditorActions, 'saved' | 'notify'>, from: 'here' | 'start',
	open: (url: string, target: string, features?: string) => Tab | null = (...request) => window.open(...request)
) {
	const { deck, peek, savedTag, target } = current();
	if (peek) return notify('이력을 보고 있어 발표를 열지 않았습니다. 지금 덱으로 돌아온 뒤 다시 여세요.');
	if (!deck.segments.length) return notify('슬라이드가 없어 발표를 열지 않았습니다.');
	// 기다리는 동안 편집기에서 다른 구간을 고르거나 지난 판을 열어도, 저장한 덱에서 누를 때 보던 자리다. 그 앞에 구간이 늘었으면 번호만 달라진다.
	const url = () => {
		const view = current();
		return presentUrl(view, from === 'start' ? 0 : stopAt({ ...view, deck: view.peek?.now ?? view.deck, target }));
	};
	if (savedTag) {
		open(url(), '_blank', 'noopener');
		return;
	}
	const tab = open('', '_blank');
	if (!tab) return notify('브라우저가 새 탭을 막아 발표를 열지 못했습니다. 이 주소의 팝업을 허용해 주세요.');
	tab.opener = null;
	wait(tab.document);
	const done = await saved(new AbortController().signal);
	if (tab.closed) return;
	if (done) return tab.location.replace(url());
	tab.close();
	notify('덱을 저장하지 못해 발표를 열지 않았습니다.');
}

function wait(page: Document) {
	const message = page.createElement('p');
	message.role = 'status';
	message.textContent = '저장하는 중입니다. 저장이 끝나면 발표가 열립니다.';
	page.title = '발표 준비';
	page.documentElement.lang = 'ko';
	page.documentElement.style.colorScheme = 'dark';
	page.body.style.cssText = 'display: grid; place-items: center; height: 100vh; margin: 0; font: 1rem system-ui';
	page.body.append(message);
}
