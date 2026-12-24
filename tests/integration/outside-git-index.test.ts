/** 다른 Git이 인덱스와 HEAD를 새 파일로 바꾸는 순간의 읽기와, 인덱스의 두 판이 조회 때문에만 다른지의 비교를 실제 Git으로 확인한다. */
import { execFileSync } from 'node:child_process';
import fs, {
	closeSync, copyFileSync, fstatSync, linkSync, mkdtempSync, openSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync,
	unlinkSync, utimesSync, writeFileSync, type BigIntStats
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { devNull, tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { bindCheckout, checkAnchor } from '../../src/slices/content-landing/checkout.server.ts';
import { indexSnapshot, sameIndex } from '../../src/slices/content-landing/index-lock.server.ts';
import { outsideStatus } from '../helpers/outside-git.ts';

const env = {
	PATH: process.env.PATH, GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: '1', GIT_OPTIONAL_LOCKS: '0',
	GIT_AUTHOR_NAME: 'test', GIT_AUTHOR_EMAIL: 'test@example.invalid',
	GIT_COMMITTER_NAME: 'test', GIT_COMMITTER_EMAIL: 'test@example.invalid'
};

async function fixture(format = 'sha1') {
	const root = realpathSync(mkdtempSync(join(tmpdir(), 'ph-outside-index-')));
	onTestFinished(() => rmSync(root, { recursive: true, force: true }));
	const file = (path: string) => join(root, path);
	const git = (...args: string[]) => execFileSync('git', args, { cwd: root, env, encoding: 'utf8' }).replace(/\n$/, '');
	git('init', '-q', '-b', 'main', '--object-format=' + format);
	for (const path of ['a.txt', 'b.txt', 'other.txt']) writeFileSync(file(path), path);
	git('add', '--all');
	git('commit', '-qm', 'seed');
	const site = await bindCheckout({ root, commonDir: file('.git'), gitDir: file('.git'), branch: 'main' });
	const stage = () => git('update-index', '--add', '--cacheinfo', '100644', git('rev-parse', 'HEAD:a.txt'), 'z.txt');
	return { root, file, git, site, index: file('.git/index'), stage };
}

/** 이름을 찾은 직후 파일이 바뀌면 lstat이 돌려주는, 이름을 잃은 옛 파일의 실제 상태다. */
function unlinked(path: string): BigIntStats {
	copyFileSync(path, path + '.old');
	const fd = openSync(path + '.old', 'r');
	unlinkSync(path + '.old');
	try {
		return fstatSync(fd, { bigint: true });
	} finally {
		closeSync(fd);
	}
}

/** 파일 함수가 불린 바로 그 순간에 다른 프로세스가 끼어든 결과를 넣는다. */
function patch(name: 'lstatSync' | 'openSync', intercept: (path: unknown, real: () => unknown) => unknown) {
	const real = fs[name];
	const install = (value: unknown) => {
		Object.assign(fs, { [name]: value });
		syncBuiltinESMExports();
	};
	install((...args: unknown[]) => intercept(args[0], (): unknown => Reflect.apply(real, fs, args)));
	onTestFinished(() => install(real));
}

it.each(['index', 'HEAD'])('%s의 상태를 읽는 사이에 이름이 새 파일을 가리키게 되면 다시 읽고, 끝없이 바뀌면 멈춘다', async (name) => {
	const { site, file } = await fixture();
	const path = file('.git/' + name);
	const gone = unlinked(path);
	expect(gone.nlink).toBe(0n);
	let left = 1;
	patch('lstatSync', (asked, real) => asked === path && left > 0 && left-- ? gone : real());
	expect(() => checkAnchor(site)).not.toThrow();
	expect(left).toBe(0);
	left = Infinity;
	expect(() => checkAnchor(site)).toThrow();
});

it.each(['조회', '스테이징'])('인덱스를 여는 사이에 %s 때문에 새 파일이 되면 그 파일을 읽어 판정한다', async (how) => {
	const { site, index, stage } = await fixture();
	const before = indexSnapshot(site);
	let opened = 0;
	patch('openSync', (asked, real) => {
		if (asked === index && !opened++) {
			if (how === '스테이징') {
				stage();
			} else {
				copyFileSync(index, index + '.lock');
				renameSync(index + '.lock', index);
			}
		}
		return real();
	});
	expect(sameIndex(site, before)).toBe(how === '조회');
	expect(opened).toBe(2);
});

it.each(['하드링크', '심볼릭 링크'])('인덱스나 HEAD가 %s이면 다시 읽지 않고 거절한다', async (kind) => {
	for (const name of ['index', 'HEAD']) {
		const { site, file } = await fixture();
		const path = file('.git/' + name);
		const copy = file('.git/copy');
		if (kind === '하드링크') {
			linkSync(path, copy);
		} else {
			renameSync(path, copy);
			symlinkSync(copy, path);
		}
		expect(() => checkAnchor(site)).toThrow();
		expect(() => indexSnapshot(site)).toThrow();
	}
});

it.each(['sha1', 'sha256'].flatMap((format) => ['2', '3', '4'].map((version) => [format, version])))(
	'%s 인덱스 %s판은 조회 전후가 같고, 항목이나 플래그가 하나라도 다르면 다르다', async (format, version) => {
		const { root, git, file, index, site, stage } = await fixture(format);
		git('config', 'core.untrackedCache', 'true');
		// 3판은 확장 플래그가 있는 인덱스에만 쓰인다.
		if (version === '3') git('update-index', '--skip-worktree', 'b.txt');
		else git('update-index', '--index-version', version);
		const clean = indexSnapshot(site);
		if (!clean) throw new Error('인덱스 없음');
		expect(clean.readUInt32BE(4)).toBe(Number(version));
		utimesSync(file('other.txt'), new Date(), new Date(Date.now() - 60_000));
		await outsideStatus(root);
		expect(readFileSync(index).equals(clean)).toBe(false);
		expect(sameIndex(site, clean)).toBe(true);

		const [a, b] = ['a.txt', 'b.txt'].map((path) => git('rev-parse', 'HEAD:' + path));
		for (const edit of [
			() => git('update-index', '--assume-unchanged', 'a.txt'), () => git('update-index', '--skip-worktree', 'a.txt'),
			() => git('update-index', '--chmod=+x', 'a.txt'), () => git('update-index', '--force-remove', 'a.txt'), stage,
			// 항목 수와 순서가 그대로인 스테이징이다. 원문 하나만 바뀌거나 길이가 같은 이름 하나만 바뀐다.
			() => git('update-index', '--cacheinfo', '100644', b, 'a.txt'),
			() => git('update-index', '--force-remove', 'a.txt', '--add', '--cacheinfo', '100644', a, '0.txt')
		]) {
			edit();
			expect(sameIndex(site, clean), String(edit)).toBe(false);
			writeFileSync(index, clean);
			expect(sameIndex(site, clean)).toBe(true);
		}
	}
);

it('v4 인덱스의 긴 이름을 앞 이름과 줄여 적든 통째로 적든 항목이 같으면 같다', async () => {
	const { git, file, index, site } = await fixture();
	const names = ['1', '2'].map((end) => 'a'.repeat(150) + end);
	for (const name of names) writeFileSync(file(name), name);
	git('add', '--all');
	git('update-index', '--index-version', '4');
	const before = indexSnapshot(site);
	// 읽기용 위치표의 단위마다 앞 이름을 통째로 지우고 다시 적는다. 지울 길이가 128을 넘어 두 바이트로 적힌다.
	git('-c', 'index.threads=9', '-c', 'index.recordOffsetTable=true', 'update-index', '--force-write-index');
	expect(readFileSync(index).equals(before ?? Buffer.alloc(0))).toBe(false);
	expect(git('ls-files', 'a*')).toBe(['a.txt', ...names].join('\n'));
	expect(sameIndex(site, before)).toBe(true);
	git('update-index', '--force-remove', names[1]);
	expect(sameIndex(site, before)).toBe(false);
});

/** Git이 만들지 않는 인덱스도 끝의 해시까지 맞춰 만든다. */
function sealed(body: Buffer): Buffer {
	const [hex] = execFileSync('openssl', ['dgst', '-sha1', '-r'], { input: body, encoding: 'utf8' }).split(' ');
	return Buffer.concat([body, Buffer.from(hex, 'hex')]);
}

it('충돌을 푼 기록과 모르는 확장은 사용자의 것으로 보고, 손상된 인덱스는 해석하지 않는다', async () => {
	const { index, site } = await fixture();
	const clean = indexSnapshot(site);
	if (!clean) throw new Error('인덱스 없음');
	const body = clean.subarray(0, -20);
	const extension = (name: string) => Buffer.concat([body, Buffer.from(name + '\0\0\0\u0004data')]);
	const broken = Buffer.from(clean);
	broken[broken.length - 1] ^= 1;
	for (const [bytes, same] of [
		[sealed(extension('TREE')), true], [sealed(extension('REUC')), false], [sealed(extension('zzzz')), false],
		[broken, false], [clean.subarray(0, 40), false], [Buffer.alloc(0), false]
	] as const) {
		writeFileSync(index, bytes);
		expect(sameIndex(site, clean)).toBe(same);
	}
	// 손상된 판끼리는 바이트가 같을 때만 같다.
	writeFileSync(index, broken);
	expect(sameIndex(site, broken)).toBe(true);
});

it('항목을 다른 파일에 나눠 둔 인덱스는 바이트가 같을 때만 같다', async () => {
	const { root, git, file, index, site } = await fixture();
	git('update-index', '--split-index');
	const before = indexSnapshot(site);
	expect(sameIndex(site, before)).toBe(true);
	utimesSync(file('other.txt'), new Date(), new Date(Date.now() - 60_000));
	await outsideStatus(root);
	expect(readFileSync(index).equals(before ?? Buffer.alloc(0))).toBe(false);
	expect(sameIndex(site, before)).toBe(false);
});
