/** 로컬에 도착한 객체로만 원격 실험 첫 열기와 충돌 재접수를 재현한다. 전송과 매체 검사는 별도 포트다. */
import { copyFile, mkdir, readFile, readdir, realpath, rename, symlink, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { gitText } from '../../src/platform/git.server.ts';
import { inWriteQueue } from '../../src/platform/write-queue.server.ts';
import {
	createExperimentOwner, prepareWriter, saveExperiment, type ExperimentOwnerPorts
} from '../../src/slices/content-landing/index.server.ts';
import { ensureInstalled } from '../../src/slices/stage-build/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { HUB, quietLog, tempDir } from '../helpers/build.ts';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
	vi.unstubAllEnvs();
	for (const cleanup of cleanups.splice(0)) await cleanup();
});

/** 같은 저장소에 서로 다른 두 커밋을 만들고 라이브와 다른 커밋의 OID를 고정한다. */
async function fixture(format = 'sha1') {
	const { dir, cleanup } = await tempDir('ph-shared-owner-');
	cleanups.push(cleanup);
	vi.stubEnv('HOME', dir);
	vi.stubEnv('XDG_CONFIG_HOME', dir);
	vi.stubEnv('pnpm_config_offline', 'true');
	const root = join(dir, 'content');
	const hubRoot = join(dir, 'hub');
	const parent = root + '.workspaces';
	await mkdir(hubRoot);
	await mkdir(root);
	for (const path of ['node_modules', 'skills']) await symlink(join(HUB, path), join(hubRoot, path));
	await gitText(hubRoot, ['init', '-b', 'main']);
	const git = (...args: string[]) => gitText(root, ['-c', 'maintenance.auto=false', ...args]);
	await git('init', '-b', 'main', '--object-format=' + format);
	for (const file of ['package.json', 'pnpm-lock.yaml']) await copyFile(join(HUB, 'examples/content', file), join(root, file));
	const commit = async (text: string) => {
		await writeFile(join(root, 'page'), text);
		await git('add', '--all');
		await git('commit', '-m', text);
		return git('rev-parse', 'HEAD');
	};
	const received = await commit('다른 기기');
	const main = await commit('라이브');
	const live = await prepareWriter({ hubRoot, contentRoot: root }, { readCheckout });
	if ('message' in live) throw new Error(live.message);
	const open = (prepare: ExperimentOwnerPorts['prepare'] = async () => true) =>
		createExperimentOwner(hubRoot, { prepare, readCheckout, resolving: async () => false });
	return { dir, root, parent, git, main, received, live, open, owner: open() };
}

/** 반영을 요청하기 전에는 main, 라이브의 미저장 파일, 공용 Git 무시 규칙과 다른 실험을 유지해야 한다. */
async function liveState(root: string) {
	const files = ['page', '.git/index', '.git/config', '.git/info/exclude'];
	return Promise.all([gitText(root, ['rev-parse', 'HEAD']), ...files.map((path) => readFile(join(root, path)))]);
}

describe.each(['sha1', 'sha256'])('도착한 전체 커밋으로 실험 준비 %s', (format) => {
	it('공유한 OID를 그대로 열고 다른 이름과 라이브를 보존하며 파일 인수 뒤에도 그 커밋에서 저장한다', async () => {
		const { live, open, root, parent, received, main, git } = await fixture(format);
		const owner = open(async (folder) => (await ensureInstalled(folder, folder, quietLog, true)) === null);
		const local = await inWriteQueue(() => owner.take(live, 'local'));
		if ('message' in local) throw new Error(local.message);
		await writeFile(join(local.root, 'page'), '수정 중');
		await writeFile(join(root, 'page'), '라이브에서 아직 저장하지 않은 내용');
		const before = await liveState(root);
		const tree = await inWriteQueue(() => owner.createShared(live, 'from-peer', received));
		expect(tree).toMatchObject({ root: join(parent, 'from-peer'), name: 'from-peer', branch: 'from-peer', owner: 'hub' });
		expect(await git('rev-parse', tree.name)).toBe(received);
		expect(await readFile(join(tree.root, 'page'), 'utf8')).toBe('다른 기기');
		expect(await gitText(tree.root, ['status', '--porcelain'])).toBe('');
		expect(await realpath(join(tree.root, '.hub/scene-kit'))).toBe(await realpath(join(HUB, 'node_modules/@presentation-hub/scene-kit')));
		expect(await readFile(join(tree.root, 'node_modules/.hub-install-hash'), 'utf8')).toMatch(/^[a-f0-9]{64}\s*$/);
		expect(await inWriteQueue(() => open().byBranch(live, tree.branch))).toEqual(tree);
		await expect(inWriteQueue(() => owner.createShared(live, tree.name, received))).rejects.toThrow(/실험/);
		await expect(inWriteQueue(() => owner.createShared(live, tree.name, main))).rejects.toThrow(/실험/);
		const files = await inWriteQueue(() => open().take(live, tree.name));
		expect(files).toEqual({ ...tree, owner: 'files' });
		if ('message' in files) throw new Error(files.message);
		await writeFile(join(files.root, 'page'), '내가 고침');
		const saved = await inWriteQueue(() => saveExperiment(files, received));
		expect(saved).toMatchObject({ problem: null, paths: ['page'] });
		expect(await git('rev-parse', saved.head + '^')).toBe(received);
		expect(await liveState(root)).toEqual(before);
		expect(await readFile(join(local.root, 'page'), 'utf8')).toBe('수정 중');
		expect(await inWriteQueue(() => owner.byName(live, local.name))).toEqual(local);
	});

	it('이미 있는 이름을 피하고 같은 충돌을 다시 받으면 인수와 편집 전후 모두 한 실험만 유지한다', async () => {
		const { live, owner, open, parent, git, main, received } = await fixture(format);
		const stem = 'sync-' + received.slice(0, 12);
		await mkdir(join(parent, stem), { recursive: true });
		await writeFile(join(parent, stem, 'memo'), '수동 폴더');
		await git('branch', stem + '-2', main);
		await git('tag', stem + '-3', main);
		await git('branch', stem + '-4/topic', main);
		const [a, b] = await Promise.all([
			inWriteQueue(() => owner.createConflict(live, received)),
			inWriteQueue(() => open().createConflict(live, received))
		]);
		expect(a).toEqual(b);
		expect(a.name).toBe(stem + '-5');
		expect(a.owner).toBe('hub');
		expect(await git('rev-parse', a.name)).toBe(received);
		await rename(join(parent, stem), join(parent, 'moved'));
		expect(await inWriteQueue(() => open().createConflict(live, received))).toEqual(a);
		const files = await inWriteQueue(() => owner.take(live, a.name));
		if ('message' in files) throw new Error(files.message);
		expect(files.owner).toBe('files');
		await writeFile(join(a.root, 'page'), '해결 중');
		expect(await inWriteQueue(() => open().createConflict(live, received))).toEqual(files);
		const saved = await inWriteQueue(() => saveExperiment(files, received));
		expect(saved.problem).toBeNull();
		expect(await inWriteQueue(() => open().createConflict(live, received))).toEqual(files);
		expect(await git('rev-parse', a.name)).toBe(saved.head);
		expect(await readFile(join(a.root, 'page'), 'utf8')).toBe('해결 중');
		expect(await readFile(join(parent, 'moved/memo'), 'utf8')).toBe('수동 폴더');
		expect(await git('rev-parse', stem + '-2')).toBe(main);
		expect(await git('rev-parse', stem + '-3')).toBe(main);
		expect(await git('rev-parse', stem + '-4/topic')).toBe(main);
		expect(await inWriteQueue(() => owner.list(live))).toEqual([files]);
	});

	it('축약·다른 포맷·없는 객체·트리·blob·태그를 커밋으로 받아들이지 않고 등록 전 멈춘다', async () => {
		const { live, git, owner, received, dir } = await fixture(format);
		await git('tag', '-a', 'annotated', '-m', '태그', received);
		const bad = [
			'main', 'HEAD', received.slice(0, 12), received.toUpperCase(), '0'.repeat(received.length), '1'.repeat(received.length),
			received.length === 64 ? received.slice(0, 40) : received + '0'.repeat(24),
			await git('rev-parse', 'HEAD^{tree}'), await git('rev-parse', 'HEAD:page'), await git('rev-parse', 'annotated')
		];
		for (const value of bad) {
			await expect(inWriteQueue(() => owner.createShared(live, 'bad', value))).rejects.toThrow(/실험/);
			await expect(inWriteQueue(() => owner.createConflict(live, value))).rejects.toThrow(/실험/);
		}
		expect(await readdir(dir)).not.toContain('content.workspaces');
		expect(await git('branch', '--format=%(refname:short)')).toBe('main');
	});
});

it('준비 중단 후 동일한 출처만 이어가며 준비되지 않은 트리를 일반 실험으로 인수하지 않는다', async () => {
	const { live, git, received, main, owner, open } = await fixture();
	const interrupted = open(async () => { throw new Error('내부 경로'); });
	await expect(inWriteQueue(() => interrupted.createShared(live, 'retry', received))).rejects.toThrow(/실험/);
	expect(await git('rev-parse', 'retry')).toBe(received);
	expect(await inWriteQueue(() => owner.list(live))).toEqual([]);
	expect(await inWriteQueue(() => owner.byName(live, 'retry'))).toHaveProperty('message');
	expect(await inWriteQueue(() => owner.take(live, 'retry'))).toHaveProperty('message');
	await expect(inWriteQueue(() => owner.createShared(live, 'retry', main))).rejects.toThrow(/실험/);
	const tree = await inWriteQueue(() => owner.createShared(live, 'retry', received));
	expect(await git('rev-parse', tree.name)).toBe(received);
	expect(tree.owner).toBe('hub');
	await expect(inWriteQueue(() => interrupted.createConflict(live, received))).rejects.toThrow(/실험/);
	const [pending] = (await git('branch', '--format=%(refname:short)')).split('\n').filter((name) => name.startsWith('sync-'));
	await expect(inWriteQueue(() => owner.createShared(live, pending, received))).rejects.toThrow(/실험/);
	expect((await inWriteQueue(() => open().createConflict(live, received))).name).toBe(pending);
});

it('의존성을 설치하지 못하는 커밋도 받은 그대로 열어 그 사본에서 고칠 수 있게 한다', async () => {
	const { live, git, received, open } = await fixture();
	const owner = open(async () => false);
	const shared = await inWriteQueue(() => owner.createShared(live, 'unbuilt', received));
	const conflict = await inWriteQueue(() => owner.createConflict(live, received));
	for (const { name } of [shared, conflict]) {
		expect(await git('rev-parse', name)).toBe(received);
		expect(await inWriteQueue(() => owner.take(live, name))).toMatchObject({ owner: 'files' });
	}
	expect(await inWriteQueue(() => owner.take(live, 'local'))).toHaveProperty('message');
});

it('선점한 폴더·브랜치·일반 실험을 덮지 않고 같은 OID인 공유 실험도 충돌 작업으로 채택하지 않는다', async () => {
	const { live, git, received, owner, parent } = await fixture();
	await mkdir(join(parent, 'manual'), { recursive: true });
	await git('branch', 'taken', received);
	const local = await inWriteQueue(() => owner.take(live, 'local'));
	for (const name of ['manual', 'taken', 'local', '../escape', 'main', 'a'.repeat(65)]) {
		await expect(inWriteQueue(() => owner.createShared(live, name, received))).rejects.toThrow(/실험/);
	}
	const preferred = 'sync-' + received.slice(0, 12);
	const first = await inWriteQueue(() => owner.createShared(live, preferred, received));
	const conflict = await inWriteQueue(() => owner.createConflict(live, received));
	expect(conflict.name).not.toBe(first.name);
	expect(await inWriteQueue(() => owner.byName(live, 'local'))).toEqual(local);
	expect(await readdir(join(parent, 'manual'))).toEqual([]);
	expect(await git('rev-parse', 'taken')).toBe(received);
});

it('공유 이름 경합에서 한 가지만 열고 준비가 끝나기 전에 바뀐 등록을 덮거나 파일을 잃지 않는다', async () => {
	const { live, git, received, main, open, owner, parent } = await fixture();
	const [first, second] = await Promise.allSettled([
		inWriteQueue(() => owner.createShared(live, 'unique', received)),
		inWriteQueue(() => owner.createShared(live, 'unique', main))
	]);
	expect(first.status).toBe('fulfilled');
	expect(second.status).toBe('rejected');
	expect(await git('rev-parse', 'unique')).toBe(received);
	const changed = open(async (folder) => {
		await writeFile(join(folder, 'page'), '작업자');
		return true;
	});
	await expect(inWriteQueue(() => changed.createConflict(live, received))).rejects.toThrow(/실험/);
	const [name] = (await readdir(parent)).filter((entry) => entry.startsWith('sync-'));
	await expect(inWriteQueue(() => owner.createConflict(live, received))).rejects.toThrow(/실험/);
	expect(await readFile(join(parent, name, 'page'), 'utf8')).toBe('작업자');
	await rename(join(parent, name), join(parent, 'original'));
	await symlink(join(parent, 'unique'), join(parent, name));
	await expect(inWriteQueue(() => owner.createConflict(live, received))).rejects.toThrow(/실험/);
	expect(await readFile(join(parent, 'unique/page'), 'utf8')).toBe('다른 기기');
	await unlink(join(parent, name));
});

it('바깥을 가리키는 링크가 든 커밋은 체크아웃 전에 거절한다', async () => {
	const { root, live, owner, git, dir } = await fixture();
	await symlink(dir, join(root, 'external'));
	await git('add', 'external');
	const tree = await git('write-tree');
	const commit = await git('commit-tree', tree, '-p', 'HEAD', '-m', '링크');
	await expect(inWriteQueue(() => owner.createShared(live, 'outside', commit))).rejects.toThrow(/실험/);
	await expect(inWriteQueue(() => owner.createConflict(live, commit))).rejects.toThrow(/실험/);
	expect(await readdir(dir)).not.toContain('content.workspaces');
	expect(await git('branch', '--format=%(refname:short)')).toBe('main');
});

it('준비 규칙이 일부 파일에만 있어도 나머지 링크를 저장하지 않고 추적 중인 설정을 보존한다', async () => {
	const { root, live, owner, git } = await fixture();
	const ignore = '.hub/scene-kit\n.agents/skills/presentation-hub-authoring-scenes\n';
	await writeFile(join(root, '.gitignore'), ignore);
	await git('add', '.gitignore');
	const commit = await git('commit-tree', await git('write-tree'), '-p', 'HEAD', '-m', '부분 설정');
	const tree = await inWriteQueue(() => owner.createShared(live, 'mixed', commit));
	expect(await readFile(join(tree.root, '.gitignore'), 'utf8')).toBe(ignore);
	expect(await gitText(tree.root, ['status', '--porcelain'])).toBe('');
	expect(await git('rev-parse', tree.name)).toBe(commit);
	expect(await inWriteQueue(() => owner.take(live, tree.name))).toMatchObject({ owner: 'files' });
});

it('소유 기록이 다른 커밋을 가리키면 이름·브랜치 조회와 인수, 충돌 재접수를 거부한다', async () => {
	const { live, received, owner, main, git } = await fixture();
	const tree = await inWriteQueue(() => owner.createConflict(live, received));
	const record = join(live.commonDir, 'presentation-hub-experiments', tree.name);
	const raw = await readFile(record, 'utf8');
	await writeFile(record, raw.replace(received, main));
	expect(await inWriteQueue(() => owner.byName(live, tree.name))).toHaveProperty('message');
	expect(await inWriteQueue(() => owner.byBranch(live, tree.name))).toHaveProperty('message');
	expect(await inWriteQueue(() => owner.take(live, tree.name))).toHaveProperty('message');
	await expect(inWriteQueue(() => owner.createConflict(live, received))).rejects.toThrow(/실험/);
	expect(await git('branch', '--format=%(refname:short)')).toBe('main\n' + tree.name);
	expect(await readFile(record, 'utf8')).toBe(raw.replace(received, main));
});
