/** 기기 사정으로 검사를 끝내지 못한 쓰기는 내용의 잘못과 다르게 답하고, 덱과 브랜치를 그대로 둔다. */
import { expect, it, vi } from 'vitest';
import { openFinals, row, tagOf } from './finals-fixture.ts';
import { format } from './deck-save-fixture.ts';

vi.setConfig({ testTimeout: 60_000 });

const reason = '검사가 제한 시간을 넘겼습니다. 잠시 뒤 다시 시도하세요.';

it('저장, 새 덱, 이름 바꾸기, 옮기기, 삭제는 검사를 끝내지 못하면 바꾼 것이 없다고 답한다', async () => {
	const f = await openFinals();
	const second = { ...f.deck, id: 'second', title: '글', segments: [row('x', 'title')] };
	expect((await f.create('second', { deck: second })).status).toBe(201);
	const start = await f.head();
	const edited = { ...f.deck, title: '고친 제목' };
	const [kept, moved] = [f.deck.segments.slice(0, 1), f.deck.segments.slice(1)];
	const talk = async () => ({ 'if-match': await f.tag() });
	const at = (id: string) => 'decks/' + id + '/deck.json';
	const writes = {
		저장: async () => f.decks('PUT', 'talk', format(edited), await talk()),
		'새 덱': async () => f.decks('POST', 'fresh', { deck: { ...second, id: 'fresh' } }, { 'if-none-match': '*' }),
		'이름 바꾸기': async () => f.service.decks(f.send('POST', '/api/decks/talk/rename', { to: 'renamed' }, await talk()), { id: 'talk', rename: true }),
		옮기기: async () => f.service.decks(f.send('POST', '/api/decks/talk/move', {
			to: { id: 'second', etag: await f.tag(at('second')) }, count: moved.length, undo: false,
			from: { ...f.deck, segments: kept }, deck: { ...second, segments: [...second.segments, ...moved] }
		}, await talk()), { id: 'talk', move: true }),
		삭제: async () => f.decks('DELETE', 'talk', null, await talk())
	};
	for (const [name, write] of Object.entries(writes)) {
		f.checks.valid = { interrupted: reason };
		expect(await f.answer(await write()), name).toMatchObject({
			status: 424, etag: null, body: { code: 'check-interrupted', message: '적용하지 않았습니다. ' + reason, reason }
		});
		// 검사 도중의 예외도 내용의 잘못이 아니다. 원문은 답에 싣지 않는다.
		f.checks.valid = new Error('사본: ' + f.root);
		expect(await f.answer(await write()), name).toMatchObject({ status: 424, body: { reason: '검사를 마치지 못했습니다. 잠시 뒤 다시 시도하세요.' } });
		f.checks.valid = false;
		const invalid = await f.answer(await write());
		expect(invalid.status, name).toBe(422);
		expect(invalid.body, name).not.toHaveProperty('code');
		expect(await f.head(), name).toBe(start);
		expect(await f.git('status', '--porcelain'), name).toBe('');
	}
	f.checks.valid = true;
	const { status, etag } = await f.answer(await writes['저장']());
	expect({ status, etag }).toEqual({ status: 204, etag: tagOf(format(edited)) });
	expect(await f.head()).not.toBe(start);
});
