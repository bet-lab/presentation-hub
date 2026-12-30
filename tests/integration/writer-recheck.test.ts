/** 후보 검사와 기록·브랜치 이동 사이에 처음 확인한 쓰기 자격을 거둔다. */
import { tracingChannel } from 'node:diagnostics_channel';
import { appendFileSync } from 'node:fs';
import { chmod, lstat, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { inWriteQueue } from '../../src/platform/write-queue.server.ts';
import { createWriteService, openWriteTransaction, prepareWriter } from '../../src/slices/content-landing/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { tempDir } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';

const path = 'write-tests/a.json';
const seed = '{"title":"seed"}';
const next = '{"title":"next"}';
const origin = 'https://hub.example';
const url = origin + '/api/hub/write-review';
let home: Awaited<ReturnType<typeof tempDir>>;

beforeEach(async () => {
	home = await tempDir('ph-writer-recheck-');
	vi.stubEnv('HOME', home.dir);
	vi.stubEnv('XDG_CONFIG_HOME', home.dir);
	vi.stubEnv('HUB_WRITER_HOOK_PROOF', undefined);
});

afterEach(async () => {
	vi.unstubAllEnvs();
	await home.cleanup();
});

async function repository(folder: string) {
	const root = join(home.dir, folder);
	await mkdir(dirname(join(root, path)), { recursive: true });
	const git = gitIn(root);
	await git('init', '-q', '-b', 'main');
	await writeFile(join(root, path), seed);
	await git('add', path);
	await git('commit', '-qm', 'seed');
	return root;
}

async function fixture(linked = false) {
	const hubRoot = await repository('hub');
	const primary = await repository('primary');
	const contentRoot = linked ? join(home.dir, 'linked live') : primary;
	if (linked) {
		await gitIn(primary)('switch', '-c', 'personal');
		await gitIn(primary)('worktree', 'add', contentRoot, 'main');
	}
	const roots = { hubRoot, contentRoot };
	const git = gitIn(contentRoot);
	const admin = (await git('rev-parse', '--absolute-git-dir')).trimEnd();
	const hook = join(primary, '.git/hooks/pre-commit');
	const marker = join(admin, 'presentation-hub-writer');
	const journal = join(admin, 'hub-write.json');
	const file = join(contentRoot, path);
	const state = async () => ({
		main: await git('rev-parse', 'refs/heads/main'), head: await readFile(join(admin, 'HEAD')),
		index: await readFile(join(admin, 'index')), disk: await readFile(file), mode: (await lstat(file)).mode,
		record: await readFile(journal).catch((cause: NodeJS.ErrnoException) => {
			if (cause.code !== 'ENOENT') throw cause;
			return null;
		})
	});
	const start = (validate: (commit: string) => Promise<boolean>) =>
		createWriteService(roots, { readCheckout, validate }, { testResources: true });
	return { roots, primary, git, file, hook, marker, journal, state, start };
}

function post(etag: string | null, action: string) {
	if (!etag) throw new Error('검토 태그가 없습니다.');
	return new Request(url, {
		method: 'POST', body: JSON.stringify({ action }),
		headers: { origin, 'content-type': 'application/json', 'if-match': etag }
	});
}

it.each(['실행 권한', '표시', '훅 폴더', '경로 설정', '중복 main', '허브 교체'])(
	'후보 검사 중 %s 변경은 승인을 거절하고 재설치하지 않는다', async (change) => {
		const { roots, file, hook, marker, state, git, start } = await fixture();
		let checked: string | undefined;
		const service = start(async (commit) => {
			checked = await git('show', commit + ':' + path);
			if (change === '실행 권한') await chmod(hook, 0o600);
			if (change === '표시') await rename(marker, marker + '.saved');
			if (change === '훅 폴더') await rename(dirname(hook), dirname(hook) + '.saved');
			if (change === '경로 설정') await git('config', 'core.hooksPath', join(home.dir, 'private-hooks'));
			if (change === '중복 main') await git('worktree', 'add', '--force', join(home.dir, 'duplicate'), 'main');
			if (change === '허브 교체') {
				await rename(roots.hubRoot, roots.hubRoot + '.saved');
				await repository('hub');
			}
			return true;
		});
		await service.ready;
		await writeFile(file, next);
		const before = await state();
		const review = await service.review(new Request(url));
		const reply = await service.review(post(review.headers.get('etag'), 'accept'));
		expect(checked).toBe(next);
		expect(reply.status).toBe(403);
		expect(await reply.text()).not.toContain(home.dir);
		expect(await state()).toEqual(before);
		if (change === '실행 권한') expect((await lstat(hook)).mode & 0o111).toBe(0);
		if (change === '표시') await expect(lstat(marker)).rejects.toMatchObject({ code: 'ENOENT' });
		if (change === '훅 폴더') await expect(lstat(dirname(hook))).rejects.toMatchObject({ code: 'ENOENT' });
	}
);

it('연결 라이브는 공용 훅과 자기 표시가 모두 있어야 버린다. 검사나 재설치는 하지 않는다', async () => {
	const { file, marker, primary, state, start } = await fixture(true);
	const validate = vi.fn(async () => true);
	const service = start(validate);
	await service.ready;
	await writeFile(file, next);
	const etag = (await service.review(new Request(url))).headers.get('etag');
	const before = await state();
	await rename(marker, marker + '.saved');
	expect((await service.review(post(etag, 'discard'))).status).toBe(403);
	expect(await state()).toEqual(before);
	await expect(lstat(marker)).rejects.toMatchObject({ code: 'ENOENT' });
	await rename(marker + '.saved', marker);
	expect((await service.review(post(etag, 'discard'))).status).toBe(204);
	expect(await state()).toEqual({ ...before, disk: Buffer.from(seed) });
	await expect(lstat(join(primary, '.git/presentation-hub-writer'))).rejects.toMatchObject({ code: 'ENOENT' });
	expect(validate).not.toHaveBeenCalled();
});

it.each(['candidate', 'recorded', 'moved'])('저장 %s 직후 권한이 사라지면 그 시점의 상태를 지킨다', async (stop) => {
	const { roots, marker, state, start } = await fixture(true);
	const writer = await prepareWriter(roots, { readCheckout });
	if ('message' in writer) throw new Error(writer.message);
	const before = await state();
	let interrupted: Awaited<ReturnType<typeof state>> | undefined;
	const tx = await openWriteTransaction(writer, async (step) => {
		if (step !== stop) return;
		await rename(marker, marker + '.saved');
		interrupted = await state();
	});
	await expect(inWriteQueue(() => tx.save({
		expected: before.main.trim(), changes: [{ path, bytes: Buffer.from(next) }], message: 'save'
	}))).rejects.toThrow(/표시/);
	const after = await state();
	expect(after).toEqual(interrupted);
	expect(after.index).toEqual(before.index);
	expect(after.disk).toEqual(before.disk);
	expect(after.main === before.main).toBe(stop !== 'moved');
	expect(after.record === null).toBe(stop === 'candidate');
	await expect(inWriteQueue(tx.recover)).rejects.toThrow(/표시/);
	if (after.record) expect(await start(async () => true).ready).toEqual({ startBlocked: true });
	expect(await state()).toEqual(after);
	await rename(marker + '.saved', marker);
	expect((await inWriteQueue(tx.recover)).problem).toBeNull();
	expect(await state()).toMatchObject({ main: after.main, disk: Buffer.from(stop === 'moved' ? next : seed), record: null });
});

it('반영 직전 인덱스를 읽다가 Git 훅 설정이 바뀌면 기록을 보존한다', async () => {
	const { roots, git, state } = await fixture();
	const writer = await prepareWriter(roots, { readCheckout });
	if ('message' in writer) throw new Error(writer.message);
	await expect(openWriteTransaction({ ...writer })).rejects.toThrow(/허가/);
	const before = await state();
	const expected = before.main.trim();
	const commit = (await git('commit-tree', 'HEAD^{tree}', '-p', expected, '-m', 'apply')).trim();
	let recorded = false;
	let changed = false;
	const tx = await openWriteTransaction(writer, async (step) => { recorded = step === 'recorded'; });
	type Spawn = { options: { file: string; args: string[] } };
	const trace = tracingChannel<Spawn>('child_process.spawn');
	const observer = {
		start({ options: { file, args } }: Spawn) {
			if (!recorded || changed || file !== 'git' || !args.includes('ls-files') || !args.includes('--stage')) return;
			changed = true;
			appendFileSync(join(writer.commonDir, 'config'), '\n[core]\n\thooksPath = changed\n');
		}
	};
	trace.subscribe(observer);
	try {
		await expect(inWriteQueue(() => tx.apply({ expected, commit }))).rejects.toThrow(/core.hooksPath/);
	} finally {
		trace.unsubscribe(observer);
	}
	expect(changed).toBe(true);
	const after = await state();
	expect(after).toEqual({ ...before, record: expect.any(Buffer) });
	expect(JSON.parse(after.record!.toString())).toEqual({ from: expected, to: commit, paths: [] });
});

it('저장 중 검사 시간 초과는 내용을 거절하지 않고 원래 파일과 커밋을 보존한다', async () => {
	const { roots, file, state } = await fixture();
	const reason = '검사가 제한 시간을 넘겼습니다.';
	const service = createWriteService(roots, {
		readCheckout, validate: async () => ({ interrupted: reason })
	}, { testResources: true });
	await service.ready;
	await writeFile(file, next);
	const before = await state();
	const review = await service.review(new Request(url));
	const reply = await service.review(post(review.headers.get('etag'), 'accept'));
	expect(reply.status).toBe(424);
	expect(await reply.json()).toEqual({ code: 'check-interrupted', message: '적용하지 않았습니다. ' + reason, reason });
	expect(await state()).toEqual(before);
	await service.close();
});
