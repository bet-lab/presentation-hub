/** 덱 저장의 길(GET 의 태그와 조건부 PUT)로 덱의 테마만 바꾼다. 되돌리기도 앞뒤를 바꿔 같은 길을 쓴다. */
import { readDeckFile, readRefusal, readThemeUndo, type ThemeUndo } from './comparison.wire.ts';
import type { DeckLanguage } from './theme-language.wire.ts';

export type ThemeChange = {
	/** 덱 하나의 저장 주소 */
	url: string;
	/** 적용을 누른 때 확인한 덱이다. 되돌릴 때는 제목을 바꿨어도 원래 덱만 되돌린다. */
	target?: { id: string; slides?: number; title?: string; tag?: string };
	/** 화면이 지금 쓴다고 보인 테마. 최신 덱이 이 테마가 아니면 바꾸지 않는다 */
	from: string;
	to: string;
	/** 적용할 때 보던 후보 폴더의 판. 덱과 같은 커밋에서 확인한다. */
	folderTag?: string | undefined;
	/** 새 테마를 지금 적용할 수 없는 까닭. 다른 탭이 테마의 상태나 덱의 언어를 바꿀 수 있어, 보내기 직전마다 방금 읽은 덱의 언어로 묻고 답을 기다린다. 되돌릴 때는 주지 않는다 */
	refusal?: (language: DeckLanguage | undefined) => string | Promise<string>;
};
type Outcome = { ok: true } | { ok: false; message: string; changed?: true; replaced?: true; staleTheme?: true; observed?: true; unread?: true };
export const checkTarget = '덱과 슬라이드 수를 다시 확인한 뒤 적용해 주세요.';

const failed = (message: string): Outcome => ({ ok: false, message });

async function readCurrent(request: typeof fetch, url: string) {
	const response = await request(url, { redirect: 'error', cache: 'no-store' }).catch(() => null);
	const deck = response?.ok ? readDeckFile(await response.text().catch(() => '')) : null;
	return { response, deck, tag: response?.headers.get('etag') };
}

const replaced = '다른 곳에서 이 덱의 테마를 바꿨습니다. 지금 쓰는 테마를 확인해 주세요.';
const unknown = '저장 결과를 확인하지 못했습니다.';

export async function checkThemeResult({ url, target, from, to }: ThemeChange, request: typeof fetch = fetch): Promise<Outcome> {
	const { deck } = await readCurrent(request, url);
	if (!deck || (target && deck.id !== target.id)) return { ok: false, unread: true, message: unknown };
	if (deck.theme === to) return { ok: false, observed: true, message: unknown };
	return deck.theme === from ? failed(unknown) : { ok: false, replaced: true, message: replaced };
}

/** 읽은 판에만 쓴다. 응답을 잃고 다시 읽은 값은 저장을 누가 했는지까지 알려 주지 않는다. */
export async function changeDeckTheme({ url, target, from, to, folderTag, refusal }: ThemeChange, request: typeof fetch = fetch): Promise<Outcome> {
	const { response: read, deck, tag } = await readCurrent(request, url);
	if (read?.status === 404) return failed('덱을 찾지 못했습니다.');
	if (!read || !deck || !tag) return failed('덱을 불러오지 못했습니다.');
	if (target && (deck.id !== target.id || (target.tag && tag !== target.tag) ||
		(target.slides !== undefined && deck.segments.length !== target.slides) ||
		(target.title !== undefined && deck.title !== target.title))) return { ok: false, changed: true, message: checkTarget };
	if (deck.theme !== from) return { ok: false, replaced: true, message: replaced };
	if (read.headers.get('x-deck-writable') !== '1') {
		return failed(read.headers.get('x-deck-held') ? '허브 밖에서 파일이 바뀌어 저장을 잠시 멈췄습니다.' : '여기에서는 덱을 저장할 수 없습니다.');
	}
	const refused = await refusal?.(deck.language);
	if (refused) return failed(refused);
	const answer = await request(url, {
		method: 'PUT', redirect: 'error', body: JSON.stringify({ ...deck, theme: to }),
		headers: { 'Content-Type': 'application/json', 'If-Match': tag, 'X-Deck-Operations': 'setDeck',
			...(folderTag && { 'X-Theme-Tag': folderTag }) }
	}).catch(() => null);
	if (answer?.status === 204) return { ok: true };
	if (!answer || answer.status >= 500) return checkThemeResult({ url, ...(target && { target }), from, to }, request);
	if (answer.status === 412) {
		const { deck: current } = await readCurrent(request, url);
		if (current && (!target || current.id === target.id)) {
			if (current.theme !== from) return { ok: false, replaced: true, message: replaced };
			const reason = await refusal?.(current.language);
			if (reason) return failed(reason);
		}
		return { ok: false, changed: true, message: checkTarget };
	}
	const message = readRefusal(await answer.json().catch(() => null)) ?? '덱의 테마를 바꾸지 못했습니다.';
	if (answer.status === 409 && answer.headers.get('x-theme-changed') === '1') return { ok: false, staleTheme: true, message };
	return failed(message);
}

const key = 'ph-theme-undo';

/** 탭에 남기는 것은 마지막 한 건의 식별자뿐이다. 주소와 이름은 현재 화면에서 다시 얻는다. */
export function lastThemeUndo() {
	try {
		const text = sessionStorage.getItem(key);
		return text ? readThemeUndo(text) : null;
	} catch {
		return null;
	}
}

export function rememberThemeUndo(record: ThemeUndo | null) {
	try {
		if (record) sessionStorage.setItem(key, JSON.stringify(record));
		else sessionStorage.removeItem(key);
	} catch {
		// 저장소를 쓸 수 없어도 열린 화면에는 되돌리기가 남는다.
	}
}
