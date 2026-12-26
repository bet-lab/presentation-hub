import { afterEach, expect, it, vi } from 'vitest';
import { deckAccess, sourceTag, submitDeck } from './create-deck.client.ts';
import type { DeckCreation } from './ports.ts';

const etag = '"' + 'b'.repeat(64) + '"';
afterEach(() => { vi.unstubAllGlobals(); });

it('읽기 전용과 권한 조회 실패를 구별하고 강한 원본 태그와 쓰기 권한이 함께 있어야 복제한다', async () => {
	const fetch = vi.fn();
	vi.stubGlobal('fetch', fetch);
	const { signal } = new AbortController();
	for (const body of [{ writable: true, held: false }, { writable: false, held: true }]) {
		fetch.mockResolvedValueOnce(Response.json(body));
		expect(await deckAccess('/api/w/work/access', signal)).toEqual(body);
	}
	for (const body of [{ writable: 'yes', held: false }, { writable: true }, null]) {
		fetch.mockResolvedValueOnce(Response.json(body));
		expect(await deckAccess('/api/w/work/access', signal)).toBeNull();
	}
	for (const [tag, writable] of [[etag, '0'], ['W/' + etag, '1'], ['old', '1'], [etag, '1']]) {
		fetch.mockResolvedValueOnce(new Response(null, { headers: { etag: tag, 'x-deck-writable': writable } }));
		expect(await sourceTag('/api/w/work/decks/one', signal)).toBe(tag === etag && writable === '1' ? etag : null);
	}
	expect(fetch).toHaveBeenLastCalledWith('/api/w/work/decks/one', { method: 'HEAD', cache: 'no-store', redirect: 'error', signal });
});

function creation() {
	const createDeckFile = vi.fn<DeckCreation['createDeckFile']>(async () => ({ ok: true, etag }));
	const openEditor = vi.fn(async () => {});
	return {
		workspace: 'work', createDeckFile, openEditor,
		deckIdIssue: (id: string) => id ? null : { rule: 'invalid-deck-id', path: '', message: 'id 필요' }
	};
}

it('빈 제목, 잘못된 이름과 같은 id 복제는 보내지 않는다. 생성한 덱은 같은 사본에서 연다', async () => {
	const ports = creation();
	const { signal } = new AbortController();
	expect(await submitDeck(ports, signal, 'one', '   ', null)).toContain('제목');
	expect(await submitDeck(ports, signal, '', '이름', null)).toBe('id 필요');
	expect(await submitDeck(ports, signal, 'one', '', { from: 'one', etag })).toContain('다른 id');
	expect(ports.createDeckFile).not.toHaveBeenCalled();
	expect(await submitDeck(ports, signal, 'one', '새 발표', null)).toBeNull();
	expect(ports.createDeckFile).toHaveBeenCalledExactlyOnceWith({
		id: 'one', workspace: 'work', source: {
			deck: { v: 1, id: 'one', title: '새 발표', canvas: { w: 1280, h: 720 }, theme: 'default', segments: [] }
		}
	});
	expect(ports.openEditor).toHaveBeenCalledExactlyOnceWith('one');
});

it('최종본으로 만들 때는 최종본의 id와 새 제목만 보내고, 제목이 비면 보내지 않는다', async () => {
	const ports = creation();
	const { signal } = new AbortController();
	const source = { final: '2026-12-28-1a2b3c4d' };
	expect(await submitDeck(ports, signal, 'again', ' ', source)).toContain('제목');
	expect(ports.createDeckFile).not.toHaveBeenCalled();
	expect(await submitDeck(ports, signal, 'again', ' 다시 쓰는 발표 ', source)).toBeNull();
	expect(ports.createDeckFile).toHaveBeenCalledExactlyOnceWith({
		id: 'again', workspace: 'work', source: { ...source, title: '다시 쓰는 발표' }
	});
	expect(ports.openEditor).toHaveBeenCalledExactlyOnceWith('again');
});

it('원본 판을 그대로 넘기고 412와 화면을 떠난 뒤의 성공으로는 이동하지 않는다', async () => {
	const ports = creation();
	const request = new AbortController();
	const source = { from: 'one', etag };
	ports.createDeckFile.mockResolvedValueOnce({ ok: false, message: '원본이 바뀌었습니다.' });
	expect(await submitDeck(ports, request.signal, 'two', '', source)).toBe('원본이 바뀌었습니다.');
	expect(ports.createDeckFile).toHaveBeenCalledExactlyOnceWith({ id: 'two', workspace: 'work', source });
	const late = submitDeck(ports, request.signal, 'two', '', source);
	request.abort();
	await late;
	expect(ports.openEditor).not.toHaveBeenCalled();
});
