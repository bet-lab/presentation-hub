/** 지운 항목이 없는 회차도 완료 시각을 남긴다. 첫 실행을 기다리는 기준 시각과 구별한다. */
import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { regularFile } from './worktree.server.ts';

export function validCleanupTime(time: number) {
	return Number.isSafeInteger(time) && time >= 0 && time < Date.UTC(10000, 0, 1);
}

/** 종료를 확인할 수 없는 프로세스는 기다린다. 같은 프로세스에 남은 다른 일정도 포함한다. */
function active(name: string) {
	const match = /^running-([1-9]\d*)-[a-f0-9-]{36}$/.exec(name);
	if (!match) return false;
	try {
		process.kill(Number(match[1]), 0);
		return true;
	} catch (error) {
		return !(error instanceof Error && 'code' in error && error.code === 'ESRCH');
	}
}

/** 각자 빈 폴더를 먼저 만든 뒤 다른 주인을 찾는다. 동시에 서로를 보면 둘 다 미룬다. */
export function claimCleanup(directory: () => string) {
	const dir = directory();
	const name = 'running-' + process.pid + '-' + randomUUID();
	const marker = join(dir, name);
	const path = join(dir, 'schedule.json');
	mkdirSync(marker, { mode: 0o700 });
	function release() {
		if (directory() === dir) rmdirSync(marker);
	}

	function save(key: 'startedAt' | 'completedAt', time: number) {
		if (!validCleanupTime(time) || directory() !== dir || !lstatSync(marker).isDirectory()) {
			throw new Error('정리 일정을 확인할 수 없습니다.');
		}
		const temp = join(dir, randomUUID() + '.tmp');
		writeFileSync(temp, JSON.stringify({ [key]: time }), { flag: 'wx', mode: 0o600, flush: true });
		try {
			renameSync(temp, path);
		} catch (error) {
			unlinkSync(temp);
			throw error;
		}
	}

	/** 없거나 깨진 기록과 미래 시각은 새 첫 주기로 바꿔 다음 재시작에도 같은 시각부터 센다. */
	function since(now: number) {
		const stat = lstatSync(path, { throwIfNoEntry: false });
		if (stat && (!stat.isFile() || stat.nlink !== 1)) throw new Error('정리 일정 파일을 확인하세요.');
		if (stat && stat.size <= 64) {
			const text = new TextDecoder().decode(regularFile(path)?.bytes);
			const match = /^\{"(?:startedAt|completedAt)":(0|[1-9]\d*)\}$/.exec(text);
			const time = Number(match?.[1]);
			if (validCleanupTime(time) && time <= now) return time;
		}
		save('startedAt', now);
		return now;
	}

	try {
		if (!readdirSync(dir).some((other) => other !== name && active(other))) {
			return { since, complete: (time: number) => save('completedAt', time), release };
		}
	} catch (error) {
		release();
		throw error;
	}
	release();
	return null;
}
