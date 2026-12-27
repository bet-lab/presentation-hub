/** 지우기 전에 세는 요청이다. 한 칸이 틀렸다고 가리키는 자료를 쓰지 않는 것으로 보면 그 자료가 지워진다. */
import { expect, it } from 'vitest';
import { unfinishedRequests } from './unfinished.wire.ts';

const file = (path: string, value: unknown) => ({ path, decoded: { ok: true as const, value } });
const request = { id: 'x', at: '2026-12-27T00:00:00Z', target: { scene: 'wave' }, text: '색을 바꿔 주세요', status: 'open' };

it('완료하지 않은 요청의 글과 대상을 주고, 시각이나 상태가 틀린 요청도 센다', () => {
	expect(unfinishedRequests([
		file('decks/book/requests/a.json', request), file('decks/book/requests/b.json', { ...request, status: 'done', reply: '바꿨습니다' }),
		file('decks/book/requests/c.json', { ...request, at: 'yesterday' }), file('library/requests/d.json', { target: { item: 'asset-a' }, status: '모름' })
	])).toEqual({ ok: true, requests: [
		{ text: request.text, target: { scene: 'wave' } }, { text: request.text, target: { scene: 'wave' } },
		{ text: 'library/requests/d.json', target: { item: 'asset-a' } }
	] });
});

it('자료를 가리키는 칸만 남기고, 꼴이 틀린 대상은 아무것도 가리키지 않는 것으로 본다', () => {
	const targets = [{ deck: 'book', segment: 'a' }, { item: 'asset-a', piece: 'x' }, { set: 'warm' }, { scene: 3 }, null, 'wave'];
	const read = unfinishedRequests(targets.map((target, index) => file(`library/requests/${index}.json`, { ...request, target })));
	expect(read.ok && read.requests.map(({ target }) => target)).toEqual([{}, { item: 'asset-a' }, { set: 'warm' }, {}, {}, {}]);
});

it.each([['JSON이 아닌 파일', { ok: false as const }], ['객체가 아닌 값', { ok: true as const, value: [request] }], ['빈 값', { ok: true as const, value: null }]])(
	'%s은 무엇을 가리키는지 알 수 없으므로 그 경로를 알린다', (_, decoded) => {
		const path = 'decks/book/requests/broken.json';
		expect(unfinishedRequests([file('library/requests/a.json', request), { path, decoded }])).toEqual({ ok: false, path });
	});
