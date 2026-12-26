import { onMount } from 'svelte';
import { beforeNavigate } from '$app/navigation';
import { watchHold } from './library-events.client.ts';

type Draft = { readonly draft: unknown; readonly saving: boolean; readonly failure: string; readonly readError: string; readonly remote: unknown };

/** 목록에서 저장된 값과 구별할 초안의 상태. 초안이 없으면 비어 있다. */
export function draftState({ draft, saving, failure, readError, remote }: Draft) {
	if (!draft) return;
	return saving ? '저장 중' : failure || readError || remote ? '저장 안 됨' : '저장 전';
}

/** SvelteKit은 한 이동에 같은 객체를 모든 콜백에 넘긴다. 한 화면의 여러 부품이 초안을 들고 있어도 한 번만 묻는다. */
const asked = new WeakSet<object>();

type Session = { readonly held: boolean; readonly drafting: boolean; refresh: () => Promise<unknown> };

/**
 * 저장하지 않은 초안이 있으면 화면을 떠나기 전에 묻고, 외부 변경으로 잠긴 동안에는 풀렸는지 다시 읽는다.
 * 거르개나 선택만 바꾸는 이동에서는 같은 편집기가 살아 있으므로 묻지 않는다. 컴포넌트를 만드는 동안 부른다.
 */
export function keepDrafts(session: Session) {
	beforeNavigate((navigation) => {
		const { from, to, willUnload, type, cancel } = navigation;
		if (!willUnload && from?.url.pathname === to?.url.pathname) return;
		if (!session.drafting || asked.has(navigation)) return;
		asked.add(navigation);
		if (type === 'leave' || !window.confirm('이동하면 저장하지 않은 초안이 사라집니다. 저장하지 않고 이동할까요?')) cancel();
	});
	onMount(() => watchHold(() => session.held, session.refresh));
}
