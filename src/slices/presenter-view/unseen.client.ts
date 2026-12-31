import type { PresenterDeck, StopNotes } from './boot.model.ts';
import { slideNumber } from './parts.client.ts';

// 청중 화면에 그림이 나오지 않은 자리를 발표자에게 알리는 글. 무엇이 일어났는지와 다음에 누를 것을 한 줄로 적는다.

/** 그림이 나오지 않은 자리. failed 가 거짓이면 불러오는 중이다. next 는 가던 쪽으로 다시 누르면 갈 자리다. blank 면 남은 그림도 없다 */
export type UnseenState = { at: number; failed: boolean; next: number | null; blank: boolean };

/** 자리의 이름과 거기에 붙일 조사. 한 슬라이드의 멈춤점이면 그 안의 몇째 장면인지까지 적는다 */
const named = (stop: StopNotes, object: boolean): string => {
	const slide = `${slideNumber(stop)}번 슬라이드`;
	if (stop.beat.value === 0) return `${slide}${object ? '를' : '로'}`;
	return `${slide}의 ${stop.beat.value + 1}번째 장면${object ? '을' : '으로'}`;
};

export function unreadText({ stops }: Pick<PresenterDeck, 'stops'>, seen: number): string {
	const stop = stops[seen];
	return stop ? `${slideNumber(stop)}번 슬라이드의 그림이나 영상을 불러오지 못했습니다. 청중에게는 빈자리로 보입니다.` : '';
}

/** seen 은 청중이 보는 자리다. 덱 밖의 자리면 빈 글이다 */
export function unseenText({ stops }: Pick<PresenterDeck, 'stops'>, seen: number, { at, failed, next, blank }: UnseenState): string {
	const stop = stops[at];
	if (stop === undefined) return '';
	if (!failed) return `${named(stop, true)} 불러오는 중입니다.`;
	const audience = blank ? '청중 화면이 비어 있습니다.' : '청중 화면은 그대로입니다.';
	const to = next === null ? undefined : stops[next];
	const key = at < seen ? '이전' : '다음';
	const todo = next === at ? `${key}을 누르면 다시 불러옵니다.`
		: to === undefined ? '전체 보기에서 다른 슬라이드를 고르세요.' : `${key}을 누르면 ${named(to, false)} 넘어갑니다.`;
	return `${named(stop, true)} 불러오지 못했습니다. ${audience} ${todo}`;
}
