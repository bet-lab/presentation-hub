import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { mkdir, readFile, readdir, rename, stat, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { withBakeLock } from '../../src/slices/stage-build/bake-output.server.ts';
import { tempDir } from '../helpers/build.ts';

let cache: string;

beforeEach(async ({ onTestFinished }) => {
	const tmp = await tempDir('ph-bake-done-');
	onTestFinished(tmp.cleanup);
	cache = tmp.dir;
});
afterEach(() => { vi.restoreAllMocks(); });

const acquire = (sources: string[] = []) => withBakeLock(cache, sources, async () => 'acquired', () => 'busy');
const pending = async () => (await readdir(cache)).filter((name) => name.startsWith('.bake-done-'));

/** 실제 잠금을 풀고 분리한 작업만 지우기 직전에 멈춘다. 신호는 이 시험의 자식 자신에게만 보낸다. */
function childArgs(action: '중단' | '일부 삭제' | '대기') {
	const url = new URL('../../src/slices/stage-build/bake-output.server.ts', import.meta.url);
	return ['--input-type=module', '-e', `
		import fs from 'node:fs';
		import { basename, dirname, join } from 'node:path';
		import { syncBuiltinESMExports } from 'node:module';
		const cache = ${JSON.stringify(cache)};
		const remove = fs.promises.rm;
		fs.promises.rm = async (path, ...args) => {
			if (dirname(path) === cache && basename(path).startsWith('.bake-done-')) {
				if (${action === '대기'}) {
					process.send('분리');
					await new Promise(resolve => process.once('message', resolve));
				} else {
					if (${action === '일부 삭제'}) fs.unlinkSync(join(path, 'result/index.html'));
					process.kill(process.pid, 'SIGKILL');
				}
			}
			return remove(path, ...args);
		};
		syncBuiltinESMExports();
		const { withBakeLock } = await import('${url.href}');
		await withBakeLock(cache, [], async work => {
			fs.mkdirSync(join(work, 'result'));
			fs.writeFileSync(join(work, 'result/index.html'), '출력');
		}, () => process.exit(2));
	`];
}

async function interrupt(partial = false) {
	const child = spawnSync(process.execPath, childArgs(partial ? '일부 삭제' : '중단'), { encoding: 'utf8', timeout: 10_000 });
	expect(child.signal, child.stderr).toBe('SIGKILL');
	const names = await pending();
	expect(names).toHaveLength(1);
	return { path: join(cache, names[0]), pid: child.pid };
}

it.for([false, true])('정리 중 강제 종료한 자기 작업만 다음 사용자가 회수한다 (일부 삭제 %s)', async (partial) => {
	await interrupt(partial);
	expect(await acquire()).toBe('acquired');
	expect(await readdir(cache)).toEqual([]);
});

it('회수 도중 다시 종료해도 그다음 실행이 작업을 회수한다', async () => {
	await interrupt();
	await interrupt();
	expect(await acquire()).toBe('acquired');
	expect(await readdir(cache)).toEqual([]);
});

it('다른 프로세스가 정리 중인 폴더와 그 안의 파일은 그대로 둔다', async () => {
	const child = spawn(process.execPath, childArgs('대기'), { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
	const done = once(child, 'exit');
	try {
		const [message] = await Promise.race([once(child, 'message'), done]);
		expect(message).toBe('분리');
		const [name] = await pending();
		expect(await acquire()).toBe('acquired');
		expect(await readFile(join(cache, name, 'result/index.html'), 'utf8')).toBe('출력');
		child.send('계속');
		expect(await done).toEqual([0, null]);
		expect(await readdir(cache)).toEqual([]);
	} finally {
		if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
		await done;
	}
});

it('이름을 복제한 폴더, 옛 형식, 고아로 보이는 링크와 추가 파일은 보존한다', async () => {
	const { path } = await interrupt();
	const moved = join(cache, 'saved');
	await rename(path, moved);
	await mkdir(join(path, 'result'), { recursive: true });
	const copy = join(path, 'result/index.html');
	await writeFile(copy, '동명');
	const old = join(cache, '.bake-done-' + randomUUID());
	await mkdir(old);
	await symlink(moved, join(cache, '.bake-done-' + randomUUID()));
	expect(await acquire()).toBe('acquired');
	expect(await readFile(copy, 'utf8')).toBe('동명');
	expect(await pending()).toHaveLength(3);
	await rename(path, join(cache, 'copy'));
	await rename(moved, path);
	const note = join(path, 'result/note');
	await writeFile(note, '보존');
	expect(await acquire()).toBe('acquired');
	expect(await readFile(note, 'utf8')).toBe('보존');
});

it('소유자 확인 중 같은 이름으로 바뀐 폴더나 확인 권한이 없는 작업은 보존한다', async () => {
	const { path, pid } = await interrupt();
	const owner = await stat(path);
	const kill = process.kill.bind(process);
	let swap = false;
	const check = vi.spyOn(process, 'kill').mockImplementation((target, signal) => {
		if (target !== pid || signal !== 0) return kill(target, signal);
		if (!swap) throw Object.assign(new Error('권한 없음'), { code: 'EPERM' });
		renameSync(path, join(cache, 'saved'));
		mkdirSync(join(path, 'result'), { recursive: true });
		writeFileSync(join(path, 'result/index.html'), '교체');
		throw Object.assign(new Error('종료'), { code: 'ESRCH' });
	});
	expect(await acquire()).toBe('acquired');
	expect(check).toHaveBeenCalledWith(pid, 0);
	expect((await stat(path)).ino).toBe(owner.ino);
	swap = true;
	expect(await acquire()).toBe('acquired');
	expect(await readFile(join(path, 'result/index.html'), 'utf8')).toBe('교체');
});

it('이제 원본으로 쓰이는 파일과 그 상위 폴더를 회수하지 않는다', async () => {
	const { path } = await interrupt();
	const source = join(path, 'result/index.html');
	for (const root of [source, join(path, 'result'), path]) {
		expect(await acquire([root])).toBe('acquired');
		expect(await readFile(source, 'utf8')).toBe('출력');
	}
});

it('회수 도중 캐시 잠금이 바뀌면 작업을 지우거나 새 주인의 잠금으로 굽지 않는다', async () => {
	const { path, pid } = await interrupt();
	const lock = join(cache, '.bake.lock');
	const kill = process.kill.bind(process);
	vi.spyOn(process, 'kill').mockImplementation((target, signal) => {
		if (target !== pid || signal !== 0) return kill(target, signal);
		renameSync(lock, join(cache, 'old'));
		mkdirSync(join(lock, 'new'), { recursive: true });
		throw Object.assign(new Error('종료'), { code: 'ESRCH' });
	});
	expect(await acquire()).toBe('busy');
	expect(await readdir(lock)).toEqual(['new']);
	expect(await readFile(join(path, 'result/index.html'), 'utf8')).toBe('출력');
});
