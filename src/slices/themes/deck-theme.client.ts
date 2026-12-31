/** 덱 저장의 길(GET 의 태그와 조건부 PUT)로 덱의 테마만 바꾼다. 되돌리기도 앞뒤를 바꿔 같은 길을 쓴다. */
import { readDeckFile, readRefusal } from './comparison.wire.ts';
import type { DeckLanguage } from './theme-language.wire.ts';

export type ThemeChange = {
	/** 덱 하나의 저장 주소 */
	url: string;
	/** 적용을 누른 때 확인한 덱이다. 되돌릴 때는 제목을 바꿨어도 원래 덱만 되돌린다. */
	target?: { id: string; slides: number; title?: string; tag?: string };
	/** 화면이 지금 쓴다고 보인 테마. 최신 덱이 이 테마가 아니면 바꾸지 않는다 */
	from: string;
	to: string;
	/** 새 테마를 지금 적용할 수 없는 까닭. 다른 탭이 테마의 상태나 덱의 언어를 바꿀 수 있어, 보내기 직전마다 방금 읽은 덱의 언어로 묻고 답을 기다린다. 되돌릴 때는 주지 않는다 */
	refusal?: (language: DeckLanguage | undefined) => string | Promise<string>;
};
type Outcome = { ok: true } | { ok: false; message: string; changed?: true };
export const checkTarget = '덱과 슬라이드 수를 다시 확인한 뒤 적용해 주세요.';

const ATTEMPTS = 3;
const failed = (message: string): Outcome => ({ ok: false, message });

/**
 * 다른 탭이 같은 덱을 고쳐 태그가 어긋나면 그 판을 다시 읽어 테마만 바꾼다. 다른 탭이 테마를 바꿨으면 덮지 않는다.
 * 답을 받지 못한 저장도 같은 태그로만 다시 보내므로 두 번 반영되지 않는다.
 */
export async function changeDeckTheme({ url, target, from, to, refusal }: ThemeChange, request: typeof fetch = fetch): Promise<Outcome> {
	let last = '';
	for (let attempt = 0; attempt <= ATTEMPTS; attempt++) {
		const read = await request(url, { redirect: 'error', cache: 'no-store' }).catch(() => null);
		if (read?.status === 404) return failed('덱을 찾지 못했습니다.');
		const tag = read?.headers.get('etag');
		const deck = read?.ok ? readDeckFile(await read.text().catch(() => '')) : null;
		if (!deck || !tag) return failed(last || '덱을 불러오지 못했습니다.');
		// 화면을 거치지 않고 원문에서 시작하는 호출도 첫 조회의 범위만 다시 보낸다.
		target ??= { id: deck.id, slides: deck.segments.length };
		// 알림보다 먼저 읽을 수 있다. 412 뒤의 재조회에도 적용 범위가 같아야 하며, 그사이 바뀐 제목은 남긴다.
		if ((target.tag && tag !== target.tag && deck.theme !== to) || deck.id !== target.id || deck.segments.length !== target.slides ||
			(!attempt && target.title !== undefined && deck.title !== target.title)) return { ok: false, changed: true, message: checkTarget };
		if (deck.theme === to) return { ok: true };
		if (deck.theme !== from) return failed('다른 곳에서 이 덱의 테마를 바꿨습니다. 지금 쓰는 테마를 확인해 주세요.');
		if (attempt === ATTEMPTS) break;
		if (read?.headers.get('x-deck-writable') !== '1') {
			return failed(read?.headers.get('x-deck-held') ? '허브 밖에서 파일이 바뀌어 저장을 잠시 멈췄습니다.' : '여기에서는 덱을 저장할 수 없습니다.');
		}
		const refused = await refusal?.(deck.language);
		if (refused) return failed(refused);
		const answer = await request(url, {
			method: 'PUT', redirect: 'error', body: JSON.stringify({ ...deck, theme: to }),
			headers: { 'Content-Type': 'application/json', 'If-Match': tag, 'X-Deck-Operations': 'setDeck' }
		}).catch(() => null);
		if (answer?.status === 204) return { ok: true };
		if (answer?.status === 412) last = '다른 곳에서 이 덱을 고치고 있습니다. 잠시 뒤 다시 시도해 주세요.';
		else if (!answer || answer.status >= 500) last = '저장 결과를 확인하지 못했습니다.';
		else return failed(readRefusal(await answer.json().catch(() => null)) ?? '덱의 테마를 바꾸지 못했습니다.');
	}
	return failed(last);
}
