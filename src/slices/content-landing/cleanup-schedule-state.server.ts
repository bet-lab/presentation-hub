/** 지운 항목이 없는 회차도 완료 시각을 남긴다. 첫 실행을 기다리는 기준 시각과 구별한다. */
import { randomUUID } from 'node:crypto';
import { lstatSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { regularFile } from './worktree.server.ts';

export function validCleanupTime(time: number) {
	return Number.isSafeInteger(time) && time >= 0 && time < Date.UTC(10000, 0, 1);
}

function schedulePath(dir: string) {
	const path = join(dir, 'schedule.json');
	const stat = lstatSync(path, { throwIfNoEntry: false });
	if (stat && !stat.isFile()) throw new Error('정리 일정 파일을 확인하세요.');
	return { path, stat };
}

/** 읽을 수 없는 일반 파일은 원본을 직접 쓰지 않고 새 파일로 교체한다. */
export function readCleanupTime(dir: string, now: number) {
	const { path, stat } = schedulePath(dir);
	if (stat?.nlink === 1 && stat.size <= 64 && (stat.mode & 0o444)) {
		try {
			const text = new TextDecoder().decode(regularFile(path)?.bytes);
			const time = Number(/^\{"(?:startedAt|completedAt)":(0|[1-9]\d*)\}$/.exec(text)?.[1]);
			if (validCleanupTime(time) && time <= now) return time;
		} catch {
			// 권한이 없거나 읽는 동안 다른 서버가 교체했다.
		}
	}
}

const temporary = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\.tmp$/;

export function writeCleanupTime(dir: string, key: 'startedAt' | 'completedAt', time: number) {
	const { path } = schedulePath(dir);
	if (!validCleanupTime(time)) throw new Error('정리 시각을 확인하세요.');
	// 다른 서버가 쓰는 중일 수 있다. 오래된 파일을 먼저 치워도 이번 기록은 계속한다.
	const cutoff = time - 3_600_000;
	for (const name of readdirSync(dir)) {
		if (!temporary.test(name)) continue;
		const file = join(dir, name);
		const stat = lstatSync(file, { throwIfNoEntry: false });
		if (stat?.isFile() && stat.nlink === 1 && stat.mtimeMs < cutoff) rmSync(file, { force: true });
	}
	const temp = join(dir, randomUUID() + '.tmp');
	try {
		writeFileSync(temp, JSON.stringify({ [key]: time }), { flag: 'wx', mode: 0o600, flush: true });
		renameSync(temp, path);
	} catch (error) {
		if (error instanceof Error && 'code' in error && error.code === 'EEXIST') throw error;
		const stat = lstatSync(temp, { throwIfNoEntry: false });
		if (stat?.isFile() && stat.nlink === 1) rmSync(temp, { force: true });
		throw error;
	}
}
