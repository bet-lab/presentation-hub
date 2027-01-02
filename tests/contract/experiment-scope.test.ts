/** 실제 비교 결과를 관리와 비교의 해석기가 읽고 같은 범위로 판단하는지 확인한다. */
import { expect, it } from 'vitest';
import { approvable } from '../../src/slices/deck-review/changes.client.ts';
import { needsConfirmation, readChanges } from '../../src/slices/deck-review/changes.wire.ts';
import { readScope } from '../../src/slices/hub-shell/experiment-scope.wire.ts';
import { deck, openChanges, segment } from '../integration/changes-fixture.ts';
import { format, path } from '../integration/deck-save-fixture.ts';

it('실험 관리와 비교가 설정과 파일, 덱, 슬라이드 번호, 차단 사유와 승인 태그까지 같은 판을 읽는다', async () => {
	const { changes, edit, commitLive, build } = await openChanges(undefined, {}, true, true);
	async function compare(ready: boolean) {
		const body = await changes();
		const review = readChanges(body);
		if (!review) throw new Error('비교 결과를 읽지 못했다');
		const scope = readScope(body);
		expect(scope).toEqual(readScope(review));
		expect(scope).toMatchObject({
			files: body.files, setup: body.setup, tag: body.tag, owner: body.owner, live: body.live, head: body.head, blocks: body.blocks
		});
		expect(approvable(review)).toBe(ready);
		expect(needsConfirmation(review)).toBe(true);
		return scope;
	}
	expect((await compare(false))?.setup).toEqual(['.gitignore', 'tsconfig.json']);
	await edit({ 'tsconfig.json': '{}\n' });
	expect((await compare(true))?.setup).toEqual(['.gitignore']);
	// 비교 화면의 목록을 받은 관리 창도 기다리면 풀리는 까닭을 가린다.
	build.settled = false;
	expect((await compare(false))?.blocks).toMatchObject([{ code: 'build', waiting: true }]);
	build.settled = true;
	await edit({ [path]: format(deck(segment('a'), segment('b', '실험'), segment('c'))) });
	expect((await compare(true))?.decks).toEqual([{
		title: '책', id: 'book', kind: 'changed', settings: [], segments: [{ now: { number: 2 }, next: { number: 2 } }]
	}]);
	await commitLive({ [path]: format(deck(segment('a'), segment('b', '라이브'), segment('c'))) });
	expect((await compare(false))?.blocks).toMatchObject([{ code: 'both' }]);
});
