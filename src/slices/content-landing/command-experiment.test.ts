import { expect, it } from 'vitest';
import { readExperimentCommand, readExperimentCommandResponse } from './command-experiment.wire.ts';

const repository = 'f'.repeat(64);
const commit = 'a'.repeat(40);
const target = { branch: 'work', checkout: { repository, commit } };

it('신청에는 이름만, 나머지 명령에는 작업 사본의 저장소와 전체 커밋을 받는다', () => {
	expect(readExperimentCommand({ action: 'try', name: 'work' })).toEqual({ action: 'try', name: 'work' });
	for (const name of ['main', '../x', 'a'.repeat(65), 'a--b', 'x/y']) {
		expect(readExperimentCommand({ action: 'try', name })).toBeNull();
	}
	for (const action of ['status', 'catchup', 'abort', 'save', 'scenes', 'themes', 'check']) {
		const command = { action, ...target };
		expect(readExperimentCommand(command)).toEqual(command);
		for (const extra of [{ root: '/tmp' }, { path: 'x' }, { branch: 'main' }, { checkout: { commit } },
			{ checkout: { repository, commit: 'main' } }, { checkout: { repository, commit, root: '/' } }]) {
			expect(readExperimentCommand({ ...command, ...extra })).toBeNull();
		}
	}
});

it('확정은 충돌 항목의 상대 이름만, 촬영은 덱 이름과 0 이상의 정지 자리만 받는다', () => {
	const resolve = { action: 'resolve', ...target, choice: 'ours', force: false };
	for (const path of ['/x', './x', 'a/../b', 'a/.Git/x', 'a/.hub/b', 'a\\b', 'a\0b', '']) {
		expect(readExperimentCommand({ ...resolve, path })).toBeNull();
	}
	const item = { ...resolve, path: 'a/공백 이름' };
	expect(readExperimentCommand(item)).toEqual(item);
	expect(readExperimentCommand({ ...item, force: 'true' })).toBeNull();
	const shot = { action: 'shot', ...target, deck: 'demo', stop: 0 };
	expect(readExperimentCommand(shot)).toEqual(shot);
	for (const stop of [-1, 0.5, '0', Number.MAX_SAFE_INTEGER + 1]) expect(readExperimentCommand({ ...shot, stop })).toBeNull();
	expect(readExperimentCommand({ ...shot, deck: '../demo' })).toBeNull();
});

it('커밋 없는 결과, 알 수 없는 상태, 불완전한 장면과 모순된 충돌 상태는 쓰지 않는다', () => {
	for (const reply of [
		{ state: 'shot', file: '/out' }, { state: 'shot', commit, file: 'relative' },
		{ state: 'checked', commit, errors: [1] }, { state: 'ok', commit },
		{ state: 'scenes', commit, scenes: [{ id: 'title' }], failedPins: [], samePins: [] }, { state: 'scenes', commit, scenes: [] },
		{ state: 'scenes', commit, scenes: [], failedPins: ['card@' + commit], samePins: [] },
		{ state: 'updated', commit, active: false, unresolved: [{ kind: 'text', path: 'a' }] }
	]) expect(readExperimentCommandResponse(reply)).toBeNull();
});

it('묶은 장면끼리 겹쳐 뺀 까닭이 든 장면 목록도 읽는다', () => {
	const [name, against] = ['card@' + commit, 'card@' + 'b'.repeat(40)];
	const reply = { state: 'scenes', commit, scenes: [], failedPins: [{ name, message: '스타일을 함께 실을 수 없다', against }], samePins: [against] };
	expect(readExperimentCommandResponse(reply)).toEqual(reply);
});
