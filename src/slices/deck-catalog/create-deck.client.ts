import type { FinalRow } from './final.wire.ts';
import type { DeckCreation } from './ports.ts';

/** 빈 목록에서도 같은 사본의 쓰기 권한을 확인한다. 실패와 읽기 전용을 구별한다. */
export async function deckAccess(url: string, signal: AbortSignal): Promise<{ writable: boolean; held: boolean } | null> {
	try {
		const response = await fetch(url, { cache: 'no-store', redirect: 'error', signal });
		if (!response.ok) return null;
		const data: unknown = await response.json();
		if (!data || typeof data !== 'object' || !('writable' in data) || !('held' in data)) return null;
		const { writable, held } = data;
		return typeof writable === 'boolean' && typeof held === 'boolean' ? { writable, held } : null;
	} catch {
		return null;
	}
}

/** 대화창을 열 때 본 원본만 복제한다. 확인 뒤에 바뀐 파일은 서버가 거부한다. */
export async function sourceTag(url: string, signal: AbortSignal): Promise<string | null> {
	try {
		const response = await fetch(url, { method: 'HEAD', cache: 'no-store', redirect: 'error', signal });
		const tag = response.headers.get('etag');
		return response.ok && response.headers.get('x-deck-writable') === '1' && tag && /^"[0-9a-f]{64}"$/.test(tag) ? tag : null;
	} catch {
		return null;
	}
}

/** 만들지 못한 이유와 고칠 칸. 칸을 고쳐도 풀리지 않는 이유에는 field가 없다. */
export type DeckRefusal = { message: string; field?: 'title' | 'id' };

const TAKEN = '같은 id의 덱이 이미 있습니다. 다른 id를 적어 주세요.';

/** 창에 적은 것. copy는 복제할 원본의 id·제목과 창을 열 때 본 태그이거나, 그 모습으로 시작할 최종본이다. theme은 빈 덱에만 쓴다. */
export type DeckDraft = {
	id: string; title: string; theme: string; copy: { from: string; name: string; etag: string } | { final: FinalRow } | null;
};

/** 보내기 전에 id와 제목을 검사한다. taken은 화면이 아는 덱 가운데 그 id가 있는지다. */
export function draftIssue(ports: DeckCreation, { id, title, copy }: DeckDraft, taken: (id: string) => boolean): DeckRefusal | null {
	const original = copy && 'from' in copy ? copy.from : null;
	if (!title.trim()) return { message: '제목을 입력해 주세요.', field: 'title' };
	if (ports.deckIdIssue(id)) return { message: 'id는 영문 소문자와 숫자로 쓰고, 단어는 하이픈으로 이어 주세요.', field: 'id' };
	if (original === id) return { message: '원본과 다른 id를 입력해 주세요.', field: 'id' };
	if (taken(id)) return { message: TAKEN, field: 'id' };
	return null;
}

/** 대상 공간 하나에만 새 파일을 만든다. 목록을 받은 뒤 다른 탭이 만든 덱이면 서버가 거절하고, 그때도 고칠 칸은 id다. */
export async function sendDeck(
	ports: DeckCreation, { id, title, theme, copy }: DeckDraft, exists: (id: string) => Promise<boolean>
): Promise<DeckRefusal | null> {
	const named = title.trim();
	try {
		const result = await ports.createDeckFile({
			id, workspace: ports.workspace,
			source: copy === null ? { deck: { v: 1, id, title: named, canvas: { w: 1280, h: 720 }, theme, segments: [] } }
				: 'final' in copy ? { final: copy.final.id, title: named } : { from: copy.from, etag: copy.etag, title: named }
		});
		if (result.ok) return null;
		return await exists(id) ? { message: result.message, field: 'id' } : { message: result.message };
	} catch {
		return { message: '덱을 만들었는지 확인하지 못했습니다. 덱 목록을 다시 불러와 확인하세요.' };
	}
}
