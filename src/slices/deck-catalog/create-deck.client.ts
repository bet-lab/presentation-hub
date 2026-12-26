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

/** id와 제목을 검사하고 대상 공간 하나에만 새 파일을 만든다. */
export async function submitDeck(
	ports: DeckCreation, signal: AbortSignal, id: string, title: string, copy: { from: string; etag: string } | { final: string } | null
) {
	if (signal.aborted) return null;
	const issue = ports.deckIdIssue(id);
	if (issue) return issue.message;
	const duplicate = copy && 'from' in copy ? copy : null;
	if (duplicate?.from === id) return '원본과 다른 id를 입력해 주세요.';
	if (!duplicate && !title.trim()) return '제목을 입력해 주세요.';
	const result = await ports.createDeckFile({
		id, workspace: ports.workspace,
		source: duplicate ?? (copy && 'final' in copy ? { final: copy.final, title: title.trim() } : { deck: { v: 1, id, title: title.trim(), canvas: { w: 1280, h: 720 }, theme: 'default', segments: [] } })
	});
	if (!result.ok) return result.message;
	if (!signal.aborted) await ports.openEditor(id);
	return null;
}
