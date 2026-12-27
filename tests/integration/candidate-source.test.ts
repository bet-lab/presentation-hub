import { execFile } from 'node:child_process';
import { copyFile, mkdir, readdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, expect, it, vi } from 'vitest';
import { extractCandidate, listCandidate, plainMedia, writeCandidate } from '../../src/slices/stage-build/candidate-source.server.ts';
import { createWorkspaceRead } from '../../src/slices/stage-build/workspace-read.server.ts';
import { HUB, tempDir } from '../helpers/build.ts';

const run = promisify(execFile);
// 한 번에 받지 못하는 크기다. 반복되는 개행이 파일의 끝으로 읽히는지도 본다.
const large = Buffer.from(Uint8Array.from({ length: 3 * 1024 * 1024 }, (_, i) => (i * 31 + (i >> 9)) % 256));

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
	vi.unstubAllEnvs();
	vi.restoreAllMocks();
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
	const objectOf = async (path: string) => {
		const oid = await git('rev-parse', 'HEAD:' + path);
		return join(root, '.git/objects', oid.slice(0, 2), oid.slice(2));
	};
	/** 꺼내는 동안 부르는 Git을 가로챈다. 인자가 셸 패턴에 맞는 명령만 script를 먼저 거친다. */
	const shim = async (pattern: string, script: string) => {
		const bin = join(dir, 'bin');
		const real = (await run('/usr/bin/which', ['git'])).stdout.trim();
		await mkdir(bin);
		await writeFile(join(bin, 'git'), '#!/bin/sh\ncase "$*" in ' + pattern + ') ' + script + ';; esac\nexec \'' + real + '\' "$@"\n', { mode: 0o755 });
		vi.stubEnv('PATH', bin);
	};
	return { dir, root, dest, git, put, commit, objectOf, shim };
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

	expect(new Set(paths?.keys())).toEqual(new Set([...files.keys(), '도구/run.sh', 'package.json', 'pnpm-lock.yaml']));
	expect(paths?.get('도구/run.sh')).toMatch(/^100755 [0-9a-f]{40}$/);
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
	await shim('*', "echo git >> '" + log + "'");
	const launched = async (oid: string, to: string) => {
		await writeFile(log, '');
		expect(await extractCandidate(root, oid, to, false)).not.toBeNull();
		return (await readFile(log, 'utf8')).split('\n').length - 1;
	};
	const before = await launched(few, dest + '-few');
	expect(before).toBeGreaterThan(0);
	expect(await launched(many, dest + '-many')).toBe(before);
	expect((await readdir(join(dest + '-many', 'media/meta/aa'))).length).toBe(200);
});

it('저장이 받는 가장 큰 파일은 꺼내고, 한 바이트라도 크면 꺼내지 않는다', async () => {
	const { root, dest, put, commit } = await repo();
	const limit = 64 * 1024 * 1024;
	await put('a.bin', Buffer.alloc(limit));
	expect(await extractCandidate(root, await commit(), dest, false)).not.toBeNull();
	expect((await stat(join(dest, 'a.bin'))).size).toBe(limit);
	await put('a.bin', Buffer.alloc(limit + 1));
	expect(await extractCandidate(root, await commit(), dest + '-over', false)).toBeNull();
});

it.each(['없는', '깨진'])('원문이 %s 파일은 받지 않는 내용으로 돌려주지 않고 까닭을 던진다. 고르지 않았으면 막지 않는다', async (state) => {
	const { root, dest, put, commit, objectOf } = await repo();
	await put('a.txt', '한 줄');
	const oid = await commit();
	await unlink(await objectOf('a.txt'));
	if (state === '깨진') await writeFile(await objectOf('a.txt'), '압축된 객체가 아니다');
	await expect(extractCandidate(root, oid, dest, false)).rejects.toThrow('파일의 원문을 읽지 못했습니다.');
	const taken = await extractCandidate(root, oid, dest, false, (path) => path !== 'a.txt');
	expect([...taken?.keys() ?? []]).toEqual(['package.json', 'pnpm-lock.yaml']);
});

it('저장소의 원문이 커밋한 이름과 다르면 길이가 같아도 꺼내지 않는다', async () => {
	const { root, dest, put, commit, objectOf } = await repo();
	await put('a.txt', '처음');
	await put('b.txt', '나중');
	const oid = await commit();
	await unlink(await objectOf('a.txt'));
	await copyFile(await objectOf('b.txt'), await objectOf('a.txt'));
	await expect(extractCandidate(root, oid, dest, false)).rejects.toThrow('파일 내용이 다릅니다.');
});

it('쓰지 않기로 고른 파일도 커밋한 원문인지는 읽어 보고, 매체의 메타와 관계만 원문을 돌려준다', async () => {
	const { root, dest, put, commit, objectOf } = await repo();
	const meta = 'media/meta/ab/one.json';
	await put('scenes/a.ts', '처음');
	await put('scenes/b.ts', '나중');
	await put(meta, '{}');
	const oid = await commit();
	const files = await listCandidate(root, oid, false) ?? [];
	const unwritten = (path: string) => path.startsWith('scenes/') || path === meta;
	expect(await writeCandidate(root, files, dest, unwritten)).toEqual([{ path: meta, bytes: Buffer.from('{}'), mode: '100644' }]);
	expect((await readdir(dest)).toSorted()).toEqual(['package.json', 'pnpm-lock.yaml']);
	await unlink(await objectOf('scenes/a.ts'));
	await copyFile(await objectOf('scenes/b.ts'), await objectOf('scenes/a.ts'));
	await expect(writeCandidate(root, files, dest + '-broken', unwritten)).rejects.toThrow('파일 내용이 다릅니다.');
});

it('매체 폴더의 이름이 정해진 꼴일 때만 폴더에 펼치지 않고 판정할 수 있다고 본다', () => {
	const hash = 'ab' + 'c'.repeat(62);
	const plain = (...paths: string[]) => plainMedia(new Map(paths.map((path) => [path, '100644 1'])));
	expect(plain(
		'decks/a/deck.json', 'mediator.json', 'media/.gitkeep', 'media/meta/.gitkeep', `media/objects/ab/${hash}`, `media/meta/ab/${hash}.json`,
		`media/derived/${hash}/webp.v1.${hash}.json`, `media/derived/${hash}/play-2.v12.${hash}.json`
	)).toBe(true);
	for (const path of [
		'media', 'media/meta', 'media/derived', `media/derived/${hash}`, 'media/meta/ab', 'Media/x', 'media/Meta/x', 'media/메모.txt',
		`media/meta/AB/${hash}.json`, `media/meta/ab/${hash.toUpperCase()}.json`, `media/derived/${hash}/inner/a.json`,
		`media/derived/${hash}/모르는 이름`, `media/derived/${hash}/WEBP.v1.${hash}.json`, `media/derived/${hash}/webp.v01.${hash}.json`
	]) expect(plain('decks/a/deck.json', path), path).toBe(false);
});

it('이미 있는 파일은 덮어쓰지 않는다', async () => {
	const { root, dest, put, commit } = await repo();
	await put('a.txt', '커밋한 내용');
	const oid = await commit();
	await mkdir(dest);
	await writeFile(join(dest, 'a.txt'), '먼저 있던 내용');
	await expect(extractCandidate(root, oid, dest, false)).rejects.toMatchObject({ code: 'EEXIST' });
	expect(await readFile(join(dest, 'a.txt'), 'utf8')).toBe('먼저 있던 내용');
});

it('쓰지 못한 파일이 있으면 함께 쓰던 파일까지 모두 끝난 뒤에 실패한다', async () => {
	const { root, dest, put, commit } = await repo();
	for (let n = 0; n < 24; n++) await put('b/' + n + '.bin', large);
	await put('a.txt', '커밋한 내용');
	const oid = await commit();
	await mkdir(dest);
	await writeFile(join(dest, 'a.txt'), '먼저 있던 내용');
	await expect(extractCandidate(root, oid, dest, false)).rejects.toMatchObject({ code: 'EEXIST' });
	/** 실패한 뒤에 부른 쪽은 폴더를 지운다. 그때 늦게 쓰는 파일이 있으면 폴더가 남는다. */
	const written = async () => {
		const names = await readdir(join(dest, 'b'));
		return Promise.all(names.sort().map(async (name) => [name, (await stat(join(dest, 'b', name))).size]));
	};
	const before = await written();
	await new Promise((resolve) => setTimeout(resolve, 200));
	expect(await written()).toEqual(before);
	expect(before.every(([, size]) => size === large.length)).toBe(true);
});

it('Git이 실패로 끝나거나 뜨지 못하면 그 까닭을 던진다', async () => {
	const { dir, root, dest, commit, shim } = await repo();
	const oid = await commit();
	await shim('*cat-file*', '/bin/cat > /dev/null; exit 7');
	await expect(extractCandidate(root, oid, dest, false)).rejects.toMatchObject({ code: 7 });
	await unlink(join(dir, 'bin/git'));
	await expect(extractCandidate(root, oid, dest, false)).rejects.toMatchObject({ code: 'ENOENT', syscall: 'spawn git' });
});

// 없는 커밋을 물은 Git은 128로 끝나고, 시한을 넘긴 Git은 종료 코드 없이 신호로 끊긴다.
it.each(['128', 'SIGTERM'])('충돌 중에 앞 발표를 꺼내지 못하면 오류의 종류(%s)만 서버에 남기고 작업 사본을 대신 읽지 않는다', async (kind) => {
	const { root, shim } = await repo();
	if (kind === 'SIGTERM') await shim('*rev-parse*', 'kill -TERM $$');
	const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
	const reader = createWorkspaceRead(HUB, root);
	await reader.pause({ root, commit: '0'.repeat(40), valid: async () => true });
	const manifest = {
		id: '0123456789abcdef', player: { html: 'player.html', js: 'player.js', css: [] }, scenes: {}, themes: {},
		signatures: { player: '플레이어', bake: '굽기', scenes: [], themes: [] }
	};
	const use = vi.fn(async () => undefined);
	await expect(reader.read({ generation: { dir: root, manifest, themeErrors: [] }, lastBuild: null }, true, use))
		.rejects.toMatchObject({ status: 503 });
	expect(use).not.toHaveBeenCalled();
	expect(warn.mock.calls).toEqual([['따라잡기 전의 발표를 꺼내지 못했습니다.', kind]]);
	await reader.release();
});
