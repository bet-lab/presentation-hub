/** 서버가 실제로 답한 합친 결과를 두 화면의 해석기가 그대로 읽는지 두 쪽의 코드로 대조한다. */
import { rm } from 'node:fs/promises';
import { afterEach, expect, it } from 'vitest';
import { readLanded } from '../../src/slices/deck-review/changes.wire.ts';
import { landedText } from '../../src/slices/hub-shell/experiment.client.ts';
import { parseResult } from '../../src/slices/hub-shell/experiment.wire.ts';
import { cleanAll } from '../helpers/clean-all.ts';
import { deck, name, openChanges, segment } from '../integration/changes-fixture.ts';
import { format, path } from '../integration/deck-save-fixture.ts';

const close: (() => Promise<void>)[] = [];
afterEach(() => cleanAll(close));
const command = { action: 'land', name } as const;

/** 비교 화면에서 승인할 때와 같은 요청으로 합친다. */
async function landed(first: object, next: object) {
	const f = await openChanges(first);
	close.push(async () => { await f.writes.close(); await rm(f.dir, { recursive: true, force: true }); });
	await f.edit({ [path]: format(next) });
	const answer = await f.post('land', (await f.changes()).tag);
	expect(answer, JSON.stringify(answer.body)).toMatchObject({ status: 200, body: { state: 'landed' } });
	return { ...f, body: answer.body };
}

it('앞 모습을 남긴 답을 성공으로 읽고 남긴 장수를 알린다', async () => {
	const { body } = await landed(deck(segment('a'), segment('b'), segment('c')), deck(segment('a', '가'), segment('b', '나'), segment('c')));
	expect(body).toMatchObject({ kept: [{ deck: 'book', segments: ['a', 'b'] }] });
	const result = parseResult(body, command);
	expect(result).toEqual(body);
	const line = '슬라이드 2장의 앞 모습을 버전으로 남겼습니다.';
	expect(result?.state === 'landed' && landedText(result)).toBe('라이브에 반영했습니다. ' + line);
	expect(readLanded(body)).toEqual([line]);
});

it('남기지 못한 답은 서버가 준 까닭을 덱마다 한 줄로 알린다', async () => {
	const { body } = await landed(deck(segment('a')), { ...deck(segment('a', '가')), canvas: { w: 1280, h: 800 } });
	expect(body).toMatchObject({ unkept: [{ deck: 'book', message: expect.stringContaining('비율') }] });
	const result = parseResult(body, command);
	expect(result).toEqual(body);
	const line = 'book: ' + body.unkept[0].message;
	expect(result?.state === 'landed' && landedText(result)).toBe('라이브에 반영했습니다.\n' + line);
	expect(readLanded(body)).toEqual([line]);
	const unknown = { ...body, unkept: [{ deck: null, message: '앞 모습을 견주지 못했습니다.' }] };
	expect(readLanded(unknown)).toEqual(['앞 모습을 견주지 못했습니다.']);
});

it('남긴 것이 없는 답도 성공으로 읽는다', async () => {
	const { body } = await landed(deck(segment('a'), segment('b'), segment('c')), deck(segment('a'), segment('b'), segment('c'), segment('d')));
	const result = parseResult(body, command);
	expect(result?.state === 'landed' && landedText(result)).toBe('라이브에 반영했습니다.');
	expect(readLanded(body)).toEqual([]);
});
