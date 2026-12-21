import { expect, it } from 'vitest';
import { readTransferCommand, readTransferCommandResponse } from './command-transfer.wire.ts';

const head = 'a'.repeat(40);
const here = { branch: 'art-3', checkout: { repository: 'b'.repeat(64), commit: head } };
const media = { ...here, token: 'c'.repeat(32) };
const synced = { state: 'synced', stage: 'done', problem: null, retry: 'none', head, remote: head, experiment: null };

it('동기화와 목록에는 인자가 없고 공유는 현재 사본만 지정한다', () => {
	for (const action of ['sync', 'shared']) {
		expect(readTransferCommand({ action })).toEqual({ action });
		for (const extra of [here, { remote: 'origin' }, { path: '/data' }, { url: 'file:///data' }]) {
			expect(readTransferCommand({ action, ...extra })).toBeNull();
		}
	}
	for (const bad of [{}, { ...here, branch: 'main' }, { ...here, branch: '../name' },
		{ ...here, checkout: { ...here.checkout, root: '/' } }, { ...here, checkout: { repository: '', commit: head } }]) {
		expect(readTransferCommand({ action: 'share', ...bad })).toBeNull();
	}
	expect(readTransferCommand({ action: 'share', ...here })).toEqual({ action: 'share', ...here });
});

it('매체 작업은 유효한 토큰과 해당 단계의 키만 허용하고 계획 한도는 UTF-8 바이트로 센다', () => {
	const plan = JSON.stringify({ added: [], files: [] });
	for (const action of ['media-begin', 'media-finish', 'media-cancel']) {
		const command = { action, ...media };
		expect(readTransferCommand(command)).toEqual(command);
		for (const extra of [{ plan }, { token: 'f'.repeat(31) }, { files: ['foo'] }, { token: 'G'.repeat(32) }]) {
			expect(readTransferCommand({ ...command, ...extra })).toBeNull();
		}
	}
	const planned = { ...media, action: 'media-plan', plan };
	expect(readTransferCommand(planned)).toEqual(planned);
	for (const bad of [undefined, '', [], '한'.repeat(350_000)]) expect(readTransferCommand({ ...planned, plan: bad })).toBeNull();
});

it('저장 커밋이 없거나 성공과 충돌이 섞인 결과, 이름이 겹치는 실험, 알 수 없는 필드를 거절한다', () => {
	const shared = { name: 'art', commit: head };
	for (const input of [
		{ state: 'media-ready', commit: head }, { state: 'media-saved' }, { state: 'media-saved', commit: '0'.repeat(40) },
		{ state: 'share', report: synced }, { state: 'sync', report: { ...synced, remote: 'd'.repeat(40) } },
		{ state: 'sync', report: { ...synced, problem: 'merge' } }, { state: 'sync', report: { ...synced, root: '/' } },
		{ state: 'shared', experiments: [shared, shared] }, { state: 'shared', experiments: [{ name: 'main', commit: head }] }
	]) expect(readTransferCommandResponse(input)).toBeNull();
	for (const input of [
		{ state: 'media-ready' }, { state: 'media-saved', commit: 'a'.repeat(64) }, { state: 'shared', experiments: [shared] },
		{ state: 'sync', report: synced }, { state: 'share', report: { ...synced, experiment: 'art' } }
	]) expect(readTransferCommandResponse(input)).toEqual(input);
});
