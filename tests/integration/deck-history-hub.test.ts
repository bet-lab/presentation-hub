/** 허브가 남긴 커밋의 제목을 이력이 그대로 읽는지, 지난 판의 정지 자리와 캡처가 맞는지 빌드한 허브에서 확인한다. */
import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import type { Hub } from '../helpers/hub.ts';
import { book, experiment, fixture, format, original } from './deck-save-fixture.ts';

const tagOf = (text: string) => '"' + createHash('sha256').update(text).digest('hex') + '"';

/** 바라는 상태로 답했는지 보고 본문을 준다. */
async function send(hub: Hub, status: number, method: string, route: string, condition: Record<string, string>, body?: object) {
	const response = await fetch(hub.url + route, {
		method, body: body && format(body), headers: { origin: hub.url, 'content-type': 'application/json', ...condition }
	});
	const text = await response.text();
	expect(response.status, route + text + hub.output()).toBe(status);
	return text;
}

type History = { versions: { commit: string; tag: string; kind: string; count: number; difference: object | null }[] };
const create = { 'if-none-match': '*' };

it.each([['라이브', '', '/api/decks/'], ['실험', '/w/paper', '/api/w/paper/decks/']])(
	'%s에서 저장·생성·복제·삭제·되돌리기를 저마다의 종류로 읽고 지난 판의 자리를 연다',
	async (_, base, api) => {
		const repo = await fixture();
		if (base) await experiment(repo.root);
		const hub = await repo.start();
		const history = async (id: string): Promise<History> => {
			const response = await fetch(hub.url + api + id + '/history');
			expect(response.status, hub.output()).toBe(200);
			return response.json();
		};
		const next = { ...book, segments: [...book.segments, { ...book.segments[0], id: 'b', props: { title: '둘째' } }] };
		const tag = tagOf(format(next));
		expect((await fetch(hub.url + base + '/decks.json')).status, hub.output()).toBe(200);
		const [first] = (await history('book')).versions;
		expect(first).toMatchObject({ kind: 'other', tag: tagOf(original), difference: { added: ['a'] } });
		await send(hub, 204, 'PUT', api + 'book', { 'if-match': first.tag, 'x-deck-operations': 'move,setNotes' }, next);
		await send(hub, 201, 'POST', api + 'copy', create, { from: 'book', etag: tag });
		await send(hub, 201, 'POST', api + 'fresh', create, { deck: { ...book, id: 'fresh' } });
		const { commit } = JSON.parse(await send(hub, 200, 'DELETE', api + 'book', { 'if-match': tag }));
		expect((await history('book')).versions[0]).toMatchObject({ commit, kind: 'delete', tag: '', difference: null });
		await send(hub, 201, 'POST', api + 'book', create, { undelete: commit });

		const { versions } = await history('book');
		expect(versions.map(({ kind, count }) => [kind, count])).toEqual([['undelete', 1], ['delete', 1], ['save', 1], ['other', 1]]);
		expect(versions[2]).toMatchObject({ tag, difference: { added: ['b'], changed: [] } });
		expect((await history('copy')).versions.map(({ kind }) => kind)).toEqual(['copy']);
		expect((await history('fresh')).versions.map(({ kind }) => kind)).toEqual(['create']);
		const old = await fetch(hub.url + api + 'book/history/' + first.commit);
		expect([old.status, old.headers.get('etag'), await old.text()]).toEqual([200, tagOf(original), original]);
		expect((await fetch(hub.url + api + 'fresh/history/' + first.commit)).status).toBe(404);

		const stops = (query = '') => fetch(hub.url + base + '/decks/book/stops' + query);
		const now = await (await stops()).json();
		expect(now).toMatchObject({ stops: 2, dropped: [] });
		// 내용이 같은 판은 지금 덱과 입력이 같아 이미 찍은 그림을 함께 쓴다.
		expect(await (await stops('?at=' + versions[2].commit)).json()).toEqual(now);
		const before = await (await stops('?at=' + first.commit)).json();
		expect(before).toMatchObject({ stops: 1, dropped: [], generation: now.generation });
		expect(before.input).not.toBe(now.input);
		expect((await stops('?at=' + first.commit + '&comparison=' + now.input)).status).toBe(409);
		const capture = await fetch(hub.url + base + '/decks/book/capture?at=' + first.commit + '&comparison=' + before.input);
		expect(capture.status).toBe(200);
		expect(await capture.text()).not.toContain('둘째');
		for (const at of [commit, first.commit.slice(0, 12), '1'.repeat(40), 'HEAD', '']) {
			expect((await stops('?at=' + at)).status, at).toBe(404);
		}
		expect((await stops('?at=' + first.commit + '&at=' + first.commit)).status).toBe(400);
		expect((await fetch(hub.url + base + '/themes/specimen/stops?at=' + first.commit)).status).toBe(400);
	}, 150_000
);
