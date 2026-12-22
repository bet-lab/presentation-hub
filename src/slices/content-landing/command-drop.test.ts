import { expect, it } from 'vitest';
import { readDropCommand, readDropCommandResponse } from './command-drop.wire.ts';

const name = 'art-2';
const token = 'a'.repeat(64);
const commit = 'b'.repeat(40);
const checkout = { repository: 'c'.repeat(64), commit };
const ref = 'refs/hub/trash/art-2/123-' + 'd'.repeat(32);
const archive = { name, ref, commit, archivedAt: 123 };

it('버리기는 확인 토큰과 명시한 작업 사본 및 원격 선택만 받는다', () => {
	const preview = { action: 'preview', name, checkout };
	const drop = { ...preview, action: 'drop', token, remote: null };
	for (const command of [preview, { ...preview, checkout: null }, drop, { ...drop, remote: commit }]) {
		expect(readDropCommand(command)).toEqual(command);
	}
	for (const bad of [
		{ ...preview, token }, { ...drop, yes: true }, { ...drop, token: 'a'.repeat(63) }, { ...drop, name: 'main' },
		{ ...drop, checkout: { ...checkout, root: '/' } }, { ...drop, name: '../art' }, { ...drop, remote: true },
		{ ...drop, remote: token }, { ...drop, remote: '0'.repeat(40) }, { action: 'drop', name, checkout, token }
	]) expect(readDropCommand(bad)).toBeNull();
});

it('복원 대상은 보관한 이름·시각·ref·전체 커밋으로만 정한다', () => {
	const restore = { action: 'restore', ref, commit };
	const dropped = { state: 'dropped', archive, remote: 'kept' };
	expect(readDropCommand(restore)).toEqual(restore);
	expect(readDropCommandResponse(dropped)).toEqual(dropped);
	for (const bad of [ref + '/x', ref.replace(name, 'main'), ref.replace('123', '0123'), 'refs/heads/art', ref + '^']) {
		expect(readDropCommand({ ...restore, ref: bad })).toBeNull();
	}
	for (const bad of [{ name: 'other' }, { archivedAt: 124 }, { commit: 'abc' }, { root: '/' }]) {
		expect(readDropCommandResponse({ ...dropped, archive: { ...archive, ...bad } })).toBeNull();
	}
	expect(readDropCommandResponse({ state: 'archives', archives: [archive, archive] })).toBeNull();
});

it('미리보기의 파일 경로·변경 여부·커밋 형식과 미반영 수가 맞아야 한다', () => {
	const preview = { name, owner: 'files', commit, live: commit, dirty: true, changes: ['a/b'], unlanded: 0, token };
	const result = { state: 'preview', preview, remote: commit };
	expect(readDropCommandResponse(result)).toEqual(result);
	for (const bad of [
		{ changes: ['/root'] }, { changes: ['..'] }, { changes: ['a', 'a'] }, { dirty: false }, { unlanded: -1 },
		{ unlanded: 1.1 }, { live: token }, { token: 'INVALID' }, { owner: 'unknown' }
	]) expect(readDropCommandResponse({ ...result, preview: { ...preview, ...bad } })).toBeNull();
});
