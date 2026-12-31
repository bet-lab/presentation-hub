import { afterEach, expect, it, vi } from 'vitest';
import { deckAccess, draftIssue, sendDeck, sourceTag, themeOptions, themeRefusal } from './create-deck.client.ts';
import type { FinalRow } from './final.wire.ts';
import type { DeckCreation, DeckJson, ThemeLanguages } from './ports.ts';

const etag = '"' + 'b'.repeat(64) + '"';
const FINAL: FinalRow = {
	id: '2026-12-28-1a2b3c4d', name: '봄 발표', made: '2026-12-28T03:00:00.000Z', deck: { id: 'talk', title: '발표', exists: true },
	slides: 1, stops: 1, size: 1, cover: true, etag
};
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

const theme = 'default';
const free = () => false;
const absent = async () => false;

/** 배선이 넣는 언어 규칙. 여기서는 한국어만 지원하는 테마와 영어 덱만 맞지 않는다 */
const languages: ThemeLanguages = {
	choices: [{ id: 'ko', name: '한국어' }, { id: 'en', name: '영어' }],
	rank: (deck, own) => deck === 'en' && own?.join() === 'ko' ? 1 : 0,
	note: (deck, own) => deck === 'en' && own?.join() === 'ko' ? '한국어만 지원' : '',
	refusal: (deck, theme) => deck === 'en' && theme.languages?.join() === 'ko' ? `${theme.name} 테마는 쓸 수 없습니다.` : '',
	warning: () => ''
};

function creation() {
	const createDeckFile = vi.fn<DeckCreation['createDeckFile']>(async () => ({ ok: true, etag }));
	return {
		workspace: 'work', languages, createDeckFile, openEditor: vi.fn(async () => {}), openList: vi.fn(async () => {}),
		deckIdIssue: (id: string) => id ? null : { rule: 'invalid-deck-id', path: '', message: 'id 필요' }
	};
}

it('빈 제목, 잘못된 이름, 같은 id 복제와 이미 있는 id는 고칠 칸을 짚어 답한다', () => {
	const ports = creation();
	const taken = (id: string) => id === 'here';
	const issues = [
		[{ id: 'one', title: '   ', theme, copy: null }, '제목을 입력해 주세요.', 'title'],
		[{ id: 'two', title: '', theme, copy: { from: 'one', name: '하나', etag } }, '제목을 입력해 주세요.', 'title'],
		[{ id: '', title: '이름', theme, copy: null }, 'id는 영문 소문자와 숫자로 쓰고, 단어는 하이픈으로 이어 주세요.', 'id'],
		[{ id: 'one', title: '이름', theme, copy: { from: 'one', name: '하나', etag } }, '원본과 다른 id를 입력해 주세요.', 'id'],
		[{ id: 'here', title: '이름', theme, copy: null }, '같은 id의 덱이 이미 있습니다. 다른 id를 적어 주세요.', 'id'],
		[{ id: 'here', title: '이름', theme, copy: { from: 'one', name: '하나', etag } }, '같은 id의 덱이 이미 있습니다. 다른 id를 적어 주세요.', 'id']
	] as const;
	for (const [draft, message, field] of issues) expect(draftIssue(ports, draft, taken)).toEqual({ message, field });
	expect(draftIssue(ports, { id: 'one', title: '이름', theme, copy: null }, free)).toBeNull();
	expect(draftIssue(ports, { id: 'two', title: '하나 사본', theme, copy: { from: 'one', name: '하나', etag } }, free)).toBeNull();
});

it('새 덱은 고른 테마의 빈 덱을, 복제는 원본의 태그와 새 제목을 보낸다', async () => {
	const ports = creation();
	expect(await sendDeck(ports, { id: 'one', title: ' 새 발표 ', theme: 'night-field', copy: null }, absent)).toBeNull();
	expect(ports.createDeckFile).toHaveBeenLastCalledWith({
		id: 'one', workspace: 'work', source: {
			deck: { v: 1, id: 'one', title: '새 발표', canvas: { w: 1280, h: 720 }, theme: 'night-field', segments: [] }
		}
	});
	const copy = { from: 'one', name: '하나', etag };
	expect(await sendDeck(ports, { id: 'two', title: ' 가을 학기 ', theme, copy }, absent)).toBeNull();
	expect(ports.createDeckFile).toHaveBeenLastCalledWith({ id: 'two', workspace: 'work', source: { from: 'one', etag, title: '가을 학기' } });
});

it('최종본으로 만들 때는 최종본의 id와 새 제목만 보내고, 제목이 비면 보내지 않는다', async () => {
	const ports = creation();
	const copy = { final: FINAL };
	expect(draftIssue(ports, { id: 'again', title: ' ', theme, copy }, free)).toEqual({ message: '제목을 입력해 주세요.', field: 'title' });
	const draft = { id: 'again', title: ' 다시 쓰는 발표 ', theme, copy };
	expect(draftIssue(ports, draft, free)).toBeNull();
	expect(await sendDeck(ports, draft, absent)).toBeNull();
	expect(ports.createDeckFile).toHaveBeenCalledExactlyOnceWith({
		id: 'again', workspace: 'work', source: { final: FINAL.id, title: '다시 쓰는 발표' }
	});
});

it('고른 슬라이드로 만들면 그 내용에 창에서 정한 id, 제목, 테마를 적는다. 글자 설정은 테마를 바꾸면 뺀다', async () => {
	const ports = creation();
	const plain: DeckJson = {
		v: 1, id: 'new-deck', title: '새 덱', canvas: { w: 1280, h: 800 }, theme, pageFrame: true,
		segments: [{ id: 'a', scene: 'title', sceneVersion: 1, seed: 1, props: { title: '첫 장' }, beats: [] }]
	};
	const chosen = { ...plain, type: { scale: 1.1 } };
	const copy = { deck: chosen };
	expect(await sendDeck(ports, { id: 'kit', title: ' 묶음 ', theme, copy }, absent)).toBeNull();
	expect(ports.createDeckFile).toHaveBeenLastCalledWith({ id: 'kit', workspace: 'work', source: { deck: { ...chosen, id: 'kit', title: '묶음' } } });
	expect(await sendDeck(ports, { id: 'kit', title: '묶음', theme: 'night-field', copy }, absent)).toBeNull();
	expect(ports.createDeckFile).toHaveBeenLastCalledWith({
		id: 'kit', workspace: 'work', source: { deck: { ...plain, id: 'kit', title: '묶음', theme: 'night-field' } }
	});
});

it('거절되면 그 id의 덱이 정말 있을 때만 id 칸을 짚고, 답을 받지 못하면 목록을 확인하게 한다', async () => {
	const ports = creation();
	const draft = { id: 'two', title: '이름', theme, copy: null };
	ports.createDeckFile.mockResolvedValue({ ok: false, message: '원본이 바뀌었습니다.' });
	expect(await sendDeck(ports, draft, absent)).toEqual({ message: '원본이 바뀌었습니다.' });
	expect(await sendDeck(ports, draft, async (id) => id === 'two')).toEqual({ message: '원본이 바뀌었습니다.', field: 'id' });
	ports.createDeckFile.mockRejectedValue(new TypeError('network'));
	expect(await sendDeck(ports, draft, absent)).toEqual({ message: '덱을 만들었는지 확인하지 못했습니다. 덱 목록을 다시 불러와 확인하세요.' });
});

const shelf = [
	{ id: 'draft', name: '초안', status: 'candidate' }, { id: 'old', name: '지난 것', status: 'retired' },
	{ id: 'default', name: '기본', status: 'adopted' }, { id: 'day', name: '낮', status: 'adopted' }
];

it('새 덱에서는 쓰는 테마와 후보만 고르고, 후보는 뒤에 표시를 달아 둔다', () => {
	expect(themeOptions(shelf, 'day', languages)).toEqual([{ id: 'default', name: '기본' }, { id: 'day', name: '낮' }, { id: 'draft', name: '초안 · 후보' }]);
	// 목록을 아직 읽지 못했어도 고른 것은 보인다
	expect(themeOptions([], 'day', languages)).toEqual([{ id: 'day', name: 'day' }]);
	expect(themeOptions(shelf, 'old', languages)[0]).toEqual({ id: 'old', name: '지난 것' });
});

it('언어를 고르면 맞지 않는 테마를 뒤에 두고 까닭을 적으며, 고른 그 테마로는 만들 수 없다고 답한다', () => {
	const ports = creation();
	const themes = [{ id: 'night', name: '밤', status: 'adopted', languages: ['ko' as const] }, ...shelf];
	expect(themeOptions(themes, 'day', languages, 'en').map(({ name }) => name)).toEqual(['기본', '낮', '초안 · 후보', '밤 · 한국어만 지원']);
	expect(themeRefusal(ports, { theme: 'night', language: 'en', copy: null }, themes)).toBe('밤 테마는 쓸 수 없습니다.');
	expect(themeRefusal(ports, { theme: 'night', copy: null }, themes)).toBe('');
	expect(themeRefusal(ports, { theme: 'day', language: 'en', copy: null }, themes)).toBe('');
	// 복제한 덱은 원본의 언어와 테마를 그대로 갖는다
	expect(themeRefusal(ports, { theme: 'night', language: 'en', copy: { from: 'one', name: '하나', etag } }, themes)).toBe('');
});

it('언어를 고른 새 덱에만 언어를 적는다', async () => {
	const ports = creation();
	await sendDeck(ports, { id: 'one', title: '하나', theme, copy: null }, absent);
	expect(ports.createDeckFile.mock.lastCall?.[0].source).not.toHaveProperty('deck.language');
	await sendDeck(ports, { id: 'two', title: '둘', theme, language: 'en', copy: null }, absent);
	expect(ports.createDeckFile.mock.lastCall?.[0].source).toHaveProperty('deck.language', 'en');
});
