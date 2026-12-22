import { onMount } from 'svelte';
import { beforeNavigate } from '$app/navigation';
import { watchHold } from './library-events.client.ts';

type Session = { readonly held: boolean; readonly drafting: boolean; refresh: () => Promise<unknown> };

/**
 * 저장하지 않은 초안이 있으면 화면을 떠나기 전에 묻고, 외부 변경으로 잠긴 동안에는 풀렸는지 다시 읽는다.
 * 거르개나 선택만 바꾸는 이동에서는 같은 편집기가 살아 있으므로 묻지 않는다. 컴포넌트를 만드는 동안 부른다.
 */
export function keepDrafts(session: Session) {
	beforeNavigate(({ from, to, willUnload, type, cancel }) => {
		if (!willUnload && from?.url.pathname === to?.url.pathname) return;
		if (!session.drafting) return;
		if (type === 'leave' || !window.confirm('이동하면 저장하지 않은 초안이 사라집니다. 저장하지 않고 이동할까요?')) cancel();
	});
	onMount(() => watchHold(() => session.held, session.refresh));
}
