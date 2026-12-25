/** 서버가 실제로 답한 최종본의 목록과 보관·이름 바꾸기·되돌리기의 답을 화면의 해석기가 그대로 읽는지 두 쪽의 코드로 대조한다. */
import { expect, expectTypeOf, it, vi } from 'vitest';
import type { FinalRowJson } from '../../src/slices/content-landing/final-store.server.ts';
import { readFinal, readFinalList, readKeepAnswer, type FinalRow } from '../../src/slices/deck-catalog/final.wire.ts';
import { openFinals, page, ready, type Baked } from '../integration/finals-fixture.ts';

vi.setConfig({ testTimeout: 120_000 });

it('덱을 지운 최종본과 그림 없는 최종본, 읽을 수 없는 최종본이 든 목록을 그대로 읽는다', async () => {
	expectTypeOf<FinalRow>().toEqualTypeOf<FinalRowJson>();
	const f = await openFinals({ files: { 'finals/2026-12-01-0000aaaa/deck.json': '{}' } });
	await f.kept();
	f.bake.cover = async () => null;
	await f.kept({ name: '그림 없는 것' });
	expect((await f.decks('DELETE', 'talk', null, { 'if-match': await f.tag() })).status).toBe(200);
	const { body } = await f.list();
	expect(body).toMatchObject({
		writable: true, finals: [{ cover: false, deck: { exists: false } }, { cover: true, deck: { exists: false } }], unreadable: [{ id: '2026-12-01-0000aaaa' }]
	});
	expect(readFinalList(body)).toEqual(body);
});

it('보관 요청의 답을 상태마다 그대로 읽고, 저장 자체의 실패는 보관의 답으로 읽지 않는다', async () => {
	const f = await openFinals();
	const html = page('덱');
	const answers: Baked[] = [
		{ state: 'checking' }, { state: 'empty' }, { state: 'failed', message: '없는 장면입니다.' }, { state: 'too-large', size: 70 * 1024 * 1024 },
		ready(html, { state: 'placeholder', placeholder: true }), ready(html, { state: 'differs', different: [2], unchecked: [3] }), ready(html, { state: 'differs' }), ready(html), ready(html)
	];
	const seen: unknown[] = [];
	for (const answer of answers) {
		f.bake.answer = async () => answer;
		const { status, body } = await f.keep();
		expect(readKeepAnswer(body), JSON.stringify(body)).toEqual(body);
		if (status === 409) expect(body.sha256 !== undefined, body.code).toBe('html' in answer);
		seen.push([status, body.code ?? body.state, body.stops]);
	}
	expect(seen).toEqual([
		[202, 'checking', undefined], [409, 'empty', undefined], [409, 'failed', undefined], [409, 'too-large', undefined],
		[409, 'placeholder', undefined], [409, 'differs', [2, 3]], [409, 'differs', undefined], [201, 'kept', undefined], [200, 'kept', undefined]
	]);
	const stale = await f.keep({ etag: '"' + '0'.repeat(64) + '"' });
	expect([stale.status, readKeepAnswer(stale.body)]).toEqual([412, null]);
});

it('이름을 바꾼 답과 되돌린 답에서 최종본을 읽고, 지운 답과 거절은 최종본으로 읽지 않는다', async () => {
	const f = await openFinals();
	const { id, etag } = await f.kept();
	const renamed = await f.change('PUT', id, { name: '가을 학회' }, { 'if-match': etag });
	const final = readFinal(renamed.body);
	expect(final).toEqual(renamed.body.final);
	expect(final).toMatchObject({ id, name: '가을 학회' });
	const stale = await f.change('PUT', id, { name: '겨울 학회' }, { 'if-match': etag });
	expect([stale.status, readFinal(stale.body)]).toEqual([412, null]);
	const removed = await f.change('DELETE', id, null, { 'if-match': final?.etag ?? '' });
	expect([removed.status, readFinal(removed.body)]).toEqual([200, null]);
	const back = await f.change('POST', id, { undelete: removed.body.commit }, { 'if-none-match': '*' });
	expect([back.status, readFinal(back.body)]).toEqual([201, final]);
});

it('다음 판의 허브가 더한 칸은 버리고, 꼴이 다른 답은 읽지 않는다', () => {
	const final: FinalRow = {
		id: '2026-12-28-1a2b3c4d', name: '봄 학회', made: '2026-12-28T05:12:33.000Z', deck: { id: 'talk', title: '발표', exists: true },
		slides: 3, stops: 5, size: 10, cover: true, etag: '"' + 'a'.repeat(64) + '"'
	};
	const list = { writable: true, finals: [final], unreadable: [] };
	expect(readFinalList({ ...list, finals: [{ ...final, place: '서울' }], later: 1 })).toEqual(list);
	expect(readKeepAnswer({ state: 'kept', final: { ...final, place: '서울' }, later: 1 })).toEqual({ state: 'kept', final });
	const { unreadable, ...short } = list;
	for (const wrong of [null, unreadable, short, { ...list, finals: [{ ...final, id: 'talk' }] }, { ...list, finals: [{ ...final, etag: '' }] }]) {
		expect(readFinalList(wrong), JSON.stringify(wrong)).toBeNull();
	}
	const refused = { state: 'refused', code: 'differs', message: '까닭' };
	for (const wrong of [null, { state: 'later' }, { state: 'kept' }, { ...refused, code: 'later' }, { ...refused, message: 1 }, { ...refused, stops: [0] }, { ...refused, sha256: 'b' }]) {
		expect(readKeepAnswer(wrong), JSON.stringify(wrong)).toBeNull();
	}
});
