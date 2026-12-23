import { execFile, execFileSync, type ChildProcess } from 'node:child_process';
import { tracingChannel } from 'node:diagnostics_channel';
import { mkdir, readdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, expect, it, vi } from 'vitest';
import { extractCandidate } from '../../src/slices/stage-build/candidate-source.server.ts';
import { tempDir } from '../helpers/build.ts';

const run = promisify(execFile);
// 파이프 하나에 다 들어가지 않는 크기다. 반복되는 개행이 파일의 끝으로 읽히는지도 본다.
const large = Buffer.from(Uint8Array.from({ length: 3 * 1024 * 1024 }, (_, i) => (i * 31 + (i >> 9)) % 256));

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
	vi.unstubAllEnvs();
	for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** 설치 입력 두 파일이 있는 저장소. 꺼낸 사본은 저장소 밖에 둔다. */
async function repo() {
	const { dir, cleanup } = await tempDir('ph-extract-test-');
	cleanups.push(cleanup);
	const root = join(dir, 'content');
	const dest = join(dir, 'copy');
	await mkdir(root);
	const git = async (...args: string[]) => (await run('git', args, {
		cwd: root,
		env: {
			PATH: process.env.PATH, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
			GIT_AUTHOR_NAME: 'Hub', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'Hub', GIT_COMMITTER_EMAIL: 'test@example.com'
		}
	})).stdout.trim();
	await git('init', '-b', 'main');
	const put = async (path: string, data: string | Buffer, mode = 0o644) => {
		await mkdir(dirname(join(root, path)), { recursive: true });
		await writeFile(join(root, path), data, { mode });
	};
	await put('package.json', '{}');
	await put('pnpm-lock.yaml', 'lockfileVersion: 9.0\n');
	const commit = async () => {
		await git('add', '-A');
		await git('commit', '-qm', '후보');
		return git('rev-parse', 'HEAD');
	};
	/** 꺼내는 동안 부르는 Git을 가로챈다. */
	const shim = async (script: string) => {
		const bin = join(dir, 'bin');
		await mkdir(bin);
		await writeFile(join(bin, 'git'), '#!/bin/sh\nexport PATH="${PATH#*:}"\n' + script + '\nexec git "$@"\n', { mode: 0o755 });
		vi.stubEnv('PATH', bin + ':' + process.env.PATH);
	};
	return { dir, root, dest, git, put, commit, shim };
}

it('빈 파일·끝 개행·Git 머리말처럼 생긴 본문·큰 이진 파일·같은 내용의 두 경로를 커밋한 바이트와 실행 비트로 꺼낸다', async () => {
	const { root, dest, put, commit } = await repo();
	const files = new Map<string, Buffer>([
		['빈 파일', Buffer.alloc(0)],
		['개행/끝.txt', Buffer.from('한 줄\n')],
		['개행/없음.txt', Buffer.from('한 줄')],
		['개행/만.txt', Buffer.from('\n\n\n')],
		['머리말.txt', Buffer.from('0'.repeat(40) + ' blob 3\nabc\n' + '1'.repeat(40) + ' missing\n')],
		['media/large.bin', large],
		['같은 내용/1.txt', Buffer.from('같다\n')],
		['같은 내용/2.txt', Buffer.from('같다\n')],
		['media/meta/aa/one.json', Buffer.from('{"width":1}\n')]
	]);
	for (const [path, data] of files) await put(path, data);
	await put('도구/run.sh', '#!/bin/sh\n', 0o755);
	const oid = await commit();
	await put('개행/끝.txt', '작업 폴더에서 고친 줄');

	const paths = await extractCandidate(root, oid, dest, false);

	expect(paths).toEqual(new Set([...files.keys(), '도구/run.sh', 'package.json', 'pnpm-lock.yaml']));
	for (const [path, data] of files) expect((await readFile(join(dest, path))).equals(data), path).toBe(true);
	expect((await stat(join(dest, '도구/run.sh'))).mode & 0o111).not.toBe(0);
	expect((await stat(join(dest, '개행/끝.txt'))).mode & 0o111).toBe(0);
});

it('파일이 늘어도 Git을 띄우는 횟수는 그대로다', async () => {
	const { dir, root, dest, put, commit, shim } = await repo();
	const few = await commit();
	for (let n = 0; n < 200; n++) await put('media/meta/aa/' + n + '.json', '{"n":' + n + '}\n');
	const many = await commit();
	const log = join(dir, 'git.log');
	await shim('echo "$1" >> \'' + log + "'");
	const launched = async (oid: string, to: string) => {
		await writeFile(log, '');
		expect(await extractCandidate(root, oid, to, false)).not.toBeNull();
		return (await readFile(log, 'utf8')).trim().split('\n').length;
	};
	const before = await launched(few, dest + '-few');
	expect(await launched(many, dest + '-many')).toBe(before);
	expect((await readdir(join(dest + '-many', 'media/meta/aa'))).length).toBe(200);
});

it.each(['빠진', '깨진'])('%s 객체가 있으면 남은 큰 파일을 기다리지 않고 꺼내지 못했다고 알린다', async (state) => {
	const { root, dest, git, put, commit } = await repo();
	await put('가운데.txt', '없앨 내용');
	await put('확인용-큰 파일.bin', large);
	const oid = await commit();
	const blob = await git('rev-parse', 'HEAD:가운데.txt');
	const object = join(root, '.git/objects', blob.slice(0, 2), blob.slice(2));
	await unlink(object);
	if (state === '깨진') await writeFile(object, '압축된 객체가 아니다');
	expect(await extractCandidate(root, oid, dest, false)).toBeNull();
});

it('서버가 바빠 읽기 전에 Git이 끝났어도 남은 출력을 모두 꺼낸다', async () => {
	const { root, dest, commit } = await repo();
	const oid = await commit();
	// 입력을 받은 Git이 끝날 때까지 이벤트 루프를 붙잡는다. 첫 파일은 놓은 뒤에 열린다.
	const spawns = tracingChannel<{ process: ChildProcess }>('child_process.spawn');
	let finished = false;
	const hold = {
		end({ process: child }: { process: ChildProcess }) {
			if (!child.spawnargs.includes('cat-file')) return;
			setImmediate(() => {
				for (const until = Date.now() + 10_000; !finished && Date.now() < until;) {
					finished = execFileSync('ps', ['-o', 'stat=', '-p', String(child.pid)], { encoding: 'utf8' }).startsWith('Z');
				}
			});
		}
	};
	spawns.subscribe(hold);
	const paths = await extractCandidate(root, oid, dest, false).finally(() => spawns.unsubscribe(hold));
	expect(finished).toBe(true);
	expect(paths).toEqual(new Set(['package.json', 'pnpm-lock.yaml']));
	expect(await readFile(join(dest, 'pnpm-lock.yaml'), 'utf8')).toBe('lockfileVersion: 9.0\n');
});

it('원문을 다 받았어도 Git이 실패로 끝났으면 꺼내지 못했다고 알린다', async () => {
	const { root, dest, commit, shim } = await repo();
	const oid = await commit();
	await shim('if [ "$1" = cat-file ]; then git "$@"; exit 1; fi');
	expect(await extractCandidate(root, oid, dest, false)).toBeNull();
});

it('이미 있는 파일은 덮어쓰지 않고, 읽다 만 Git을 남기지 않는다', async () => {
	const { root, dest, put, commit } = await repo();
	await put('a.txt', '커밋한 내용');
	await put('b-large.bin', large);
	const oid = await commit();
	await mkdir(dest);
	await writeFile(join(dest, 'a.txt'), '먼저 있던 내용');
	await expect(extractCandidate(root, oid, dest, false)).rejects.toMatchObject({ code: 'EEXIST' });
	expect(await readFile(join(dest, 'a.txt'), 'utf8')).toBe('먼저 있던 내용');
	// pgrep은 맞는 프로세스가 없을 때 1로 끝난다.
	await expect(run('pgrep', ['-P', String(process.pid), '-f', 'cat-file'])).rejects.toMatchObject({ code: 1 });
});

it('목록을 읽은 뒤 Git을 띄우지 못하면 그 까닭을 던진다', async () => {
	const { dir, root, dest, commit, shim } = await repo();
	const oid = await commit();
	const git = (await run('/usr/bin/which', ['git'])).stdout.trim();
	await shim('[ "$1" = ls-tree ] && /bin/rm "$0"\nexec \'' + git + '\' "$@"');
	vi.stubEnv('PATH', join(dir, 'bin'));
	await expect(extractCandidate(root, oid, dest, false)).rejects.toMatchObject({ code: 'ENOENT', syscall: 'spawn git' });
});
