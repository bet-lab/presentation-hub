// 덱 목록 화면이 목록을 받는다. 받는 데 오래 걸릴 때만 뼈대를 띄우도록 그 때를 알린다.
import { readDeckList, type DeckListJson } from './list.wire.ts';

/** 목록을 받는 데 이만큼(ms)보다 오래 걸릴 때만 뼈대를 띄운다(허브 화면 계획 6.2절) */
export const SKELETON_DELAY_MS = 300;

/**
 * 덱 목록을 받아 읽는다. 답이 200 이 아니거나 JSON 이 아니거나 꼴이 틀리거나 요청이 닿지 못하면 null 이다.
 * 주소는 배선이 resolve() 로 지어 넘기고, fetch 는 브라우저의 것을 넘긴다(시험은 대역을 준다)
 */
export async function loadDeckList(o: { url: string; fetch: (input: string) => Promise<Response> }): Promise<DeckListJson | null> {
	try {
		const response = await o.fetch(o.url);
		if (response.status !== 200) return null;
		return readDeckList(await response.json());
	} catch {
		return null;
	}
}

/**
 * pending 이 SKELETON_DELAY_MS 안에 끝나지 않으면 slow 를 한 번 부른다. 안에 끝나면 부르지 않는다. 끝나면(실패해도) 타이머를 걷고
 * pending 의 결과나 실패를 그대로 돌려준다. 타이머는 창 객체로 받는다(시험은 가짜 타이머를 건 창을 준다)
 */
export async function revealWhenSlow<T>(
	pending: Promise<T>,
	o: { win: Pick<Window, 'setTimeout' | 'clearTimeout'>; slow: () => void }
): Promise<T> {
	const timer = o.win.setTimeout(o.slow, SKELETON_DELAY_MS);
	try {
		return await pending;
	} finally {
		o.win.clearTimeout(timer);
	}
}
