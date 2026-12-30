/** 임시 내용 저장소에서만 허브가 만든 실험을 버린다. 로컬 Git에만 연결한다. */
import { createHash } from 'node:crypto';
import { statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { chmod, copyFile, mkdir, readFile, rename, symlink, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { gitText } from '../../src/platform/git.server.ts';
import { inWriteQueue } from '../../src/platform/write-queue.server.ts';
import {
	dropExperiment, dropPending, inspectDrop, pendingReason, protectedDropRefs, readDropArchive, recoverDrops, restoreDrop,
	type DropPorts
} from '../../src/slices/content-landing/drop.server.ts';
import { createExperimentOwner, prepareWriter } from '../../src/slices/content-landing/index.server.ts';
import { ensureInstalled } from '../../src/slices/stage-build/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { HUB, quietLog, tempDir } from '../helpers/build.ts';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
	vi.unstubAllEnvs();
	for (const cleanup of cleanups.splice(0)) await cleanup();
});

const now = 1_800_000_000_123;
async function setup(format = 'sha1') {
	const { dir, cleanup } = await tempDir('ph-drop-');
	cleanups.push(cleanup);
	vi.stubEnv('HOME', dir);
	vi.stubEnv('XDG_CONFIG_HOME', dir);
	const root = join(dir, 'my content');
	const hubRoot = join(dir, 'hub');
	await mkdir(hubRoot);
	await mkdir(root);
	await gitText(hubRoot, ['init', '-b', 'main']);
	for (const path of ['node_modules', 'skills']) await symlink(join(HUB, path), join(hubRoot, path));
	const git = (...args: string[]) => gitText(root, args);
	await git('init', '-b', 'main', '--object-format=' + format);
	await writeFile(join(root, 'deck'), '처음');
	await writeFile(join(root, 'delete'), '삭제할 파일');
	await writeFile(join(root, '.gitignore'), '*.cache\n');
	await git('add', '--all');
	await git('commit', '-m', '라이브');
	const live = await prepareWriter({ hubRoot, contentRoot: root }, { readCheckout });
	if ('message' in live) throw new Error(live.message);
	const owner = createExperimentOwner(hubRoot, { readCheckout, prepare: async () => true, resolving: async () => false });
	const name = 'topic';
	const tree = await inWriteQueue(() => owner.take(live, name));
	if ('message' in tree) throw new Error(tree.message);
	const events: string[] = [];
	const ports: DropPorts = {
		byName: owner.byName, now: () => now,
		pause: async (tree) => { events.push('pause ' + tree.name); },
		track: async (tree) => { events.push('track ' + tree.name); },
		forget: async (name) => { events.push('forget ' + name); }
	};
	const inspect = () => inWriteQueue(() => inspectDrop(live, name, ports));
	const drop = (token: string) => inWriteQueue(() => dropExperiment(live, name, token, ports));
	const restart = () => inWriteQueue(() => recoverDrops(live, ports));
	return { dir, hubRoot, live, owner, tree, git, name, events, ports, inspect, drop, restart };
}

/** 무시되는 폴더에 그곳에만 커밋이 있는 저장소를 둔다. 이름으로는 저장소인지 알 수 없다. */
async function independent(root: string, folder: string) {
	const nested = join(root, 'data.cache', folder);
	await gitText(root, ['init', '--bare', '-b', 'main', nested]);
	const tree = await gitText(nested, ['hash-object', '-w', '-t', 'tree', '/dev/null']);
	const commit = await gitText(nested, ['commit-tree', tree, '-m', '여기에만 있는 커밋']);
	await gitText(nested, ['update-ref', 'refs/heads/main', commit]);
	return { nested, commit };
}

it.each(['sha1', 'sha256'])('보관과 되살리기가 변경·실행 권한·삭제를 지키고 무시 파일을 제외한다 (%s)', async (format) => {
	const { tree, git, live, name, ports, owner, events, inspect, drop } = await setup(format);
	const head = await git('rev-parse', name);
	const main = await git('rev-parse', 'main');
	await chmod(join(tree.root, 'deck'), 0o755);
	await unlink(join(tree.root, 'delete'));
	await writeFile(join(tree.root, '추가'), '내용');
	await writeFile(join(tree.root, 'test.cache'), '무시');
	const preview = await inspect();
	expect(preview).toMatchObject({
		name, owner: 'files', live: main, commit: head, dirty: true, changes: ['deck', 'delete', '추가'], unlanded: 1
	});
	expect(events).toEqual([]);
	const archived = await drop(preview.token);
	expect(archived).toMatchObject({ name, archivedAt: now });
	expect(await readDropArchive(live, archived.ref, archived.commit)).toEqual(archived);
	expect(await git('rev-parse', archived.ref + '^')).toBe(head);
	expect(await git('rev-parse', 'main')).toBe(main);
	expect(await git('branch', '--list', name)).toBe('');
	expect(await git('ls-tree', archived.ref, 'deck')).toMatch(/^100755 /);
	expect(await git('ls-tree', archived.ref, 'test.cache', 'delete', '.hub')).toBe('');
	expect(await git('show', archived.ref + ':추가')).toBe('내용');
	expect(events).toEqual(['pause topic', 'forget topic']);
	expect(dropPending(live, name)).toBe(false);
	expect(protectedDropRefs(live).size).toBe(0);
	await expect(readDropArchive(live, archived.ref, main)).rejects.toThrow();
	const forged = archived.ref.replace(String(now), '1');
	await git('update-ref', forged, archived.commit);
	await expect(readDropArchive(live, forged, archived.commit)).rejects.toThrow();
	const restore = () => inWriteQueue(() => restoreDrop(live, archived.ref, archived.commit, { ...ports, createShared: owner.createShared }));
	const restored = await restore();
	expect(restored.owner).toBe('hub');
	expect(await readFile(join(restored.root, '추가'), 'utf8')).toBe('내용');
	expect(await git('rev-parse', name)).toBe(archived.commit);
	expect(events.at(-1)).toBe('track topic');
	await expect(restore()).rejects.toThrow();
	expect(await git('rev-parse', archived.ref)).toBe(archived.commit);
});

it('보관 ref를 옮긴 직후 실제 쓰기 프로세스를 강제 종료하고 뒤늦은 편집까지 보관한다', async () => {
	const { live, tree, name, inspect, restart, git } = await setup();
	const { token } = await inspect();
	const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
		import { writeFile } from 'node:fs/promises';
		import { inWriteQueue } from './src/platform/write-queue.server.ts';
		import { dropExperiment } from './src/slices/content-landing/drop.server.ts';
		const { live, tree, name, token } = JSON.parse(process.argv[1]);
		await inWriteQueue(() => dropExperiment(live, name, token, {
			byName: async () => tree, pause: async () => {}, track: async () => {}, forget: async () => {},
			progress: async (at, moved) => {
				if (at !== 'published') return;
				await writeFile(moved + '/deck', '종료 직전 바뀐 내용');
				process.kill(process.pid, 'SIGKILL');
			}
		}));
	`, JSON.stringify({ live, tree, name, token })], { cwd: HUB, encoding: 'utf8', timeout: 30_000 });
	expect(child.signal, child.stderr).toBe('SIGKILL');
	const [ref] = protectedDropRefs(live);
	const initial = await git('rev-parse', ref);
	const report = await restart();
	expect(report.pending).toEqual([]);
	expect(report.archived[0].ref).toBe(ref);
	expect(await git('rev-parse', ref + '^')).toBe(initial);
	expect(await git('show', ref + ':deck')).toBe('종료 직전 바뀐 내용');
});

it('수동 브랜치와 라이브를 거절하고 다른 실험·본문·쓰기 주체·HEAD에 지난 확인을 재사용하지 않는다', async () => {
	const { live, tree, owner, name, git, ports, events, inspect, drop } = await setup();
	const other = await inWriteQueue(() => owner.take(live, 'other'));
	if ('message' in other) throw new Error(other.message);
	await git('branch', 'manual', 'main');
	const preview = await inspect();
	await expect(inspectDrop(live, name, ports)).rejects.toThrow(/큐/);
	await expect(recoverDrops(live, ports)).rejects.toThrow(/큐/);
	for (const branch of ['manual', 'main', '../topic', 'other']) {
		await expect(inWriteQueue(() => dropExperiment(live, branch, preview.token, ports))).rejects.toThrow();
	}
	await inWriteQueue(() => owner.take(live, name, 'hub'));
	await expect(drop(preview.token)).rejects.toThrow();
	expect((await inspect()).owner).toBe('hub');
	await inWriteQueue(() => owner.take(live, name, 'files'));
	await writeFile(join(tree.root, 'deck'), '초안');
	const dirty = await inspect();
	await writeFile(join(tree.root, 'deck'), '수정');
	await expect(drop(dirty.token)).rejects.toThrow();
	const fresh = await inspect();
	await git('update-ref', 'refs/heads/' + name, await git('rev-parse', 'main'));
	await expect(drop(fresh.token)).rejects.toThrow();
	expect(events).toEqual([]);
	expect(await readFile(join(tree.root, 'deck'), 'utf8')).toBe('수정');
	expect(await readFile(join(other.root, 'deck'), 'utf8')).toBe('처음');
	expect(await git('rev-parse', 'manual')).toBe(preview.live);
});

it('미완 매체·따라잡기·쓰기와 인덱스, 읽을 수 없는 링크를 보호한다', async () => {
	const { tree, events, inspect, drop } = await setup();
	const { token } = await inspect();
	for (const path of ['hub-media-add.json', 'hub-collect.json', 'hub-catchup.json', 'hub-write.json', 'index.lock', 'MERGE_HEAD']) {
		const file = join(tree.gitDir, path);
		await writeFile(file, '미완');
		await expect(drop(token)).rejects.toThrow();
		expect(await readFile(file, 'utf8')).toBe('미완');
		await unlink(file);
	}
	await symlink(join(tree.root, 'deck'), join(tree.root, 'alias'));
	await expect(inspect()).rejects.toThrow();
	await unlink(join(tree.root, 'alias'));
	await writeFile(join(tree.root, 'deck'), '인덱스에만 남는 글');
	await gitText(tree.root, ['add', 'deck']);
	await writeFile(join(tree.root, 'deck'), '처음');
	await expect(drop(token)).rejects.toThrow();
	expect(await gitText(tree.root, ['show', ':deck'])).toBe('인덱스에만 남는 글');
	expect(events).toEqual([]);
});

it('자동 저장을 멈추는 동안 바뀐 편집과 Git 이동 실패는 원래 경로에 남기고 감시를 다시 켠다', async () => {
	const { tree, git, ports, events, inspect, drop, live, name } = await setup();
	const pause = ports.pause;
	ports.pause = async (tree) => {
		await pause(tree);
		await writeFile(join(tree.root, 'deck'), '방금 변경');
	};
	await expect(drop((await inspect()).token)).rejects.toThrow();
	ports.pause = pause;
	await writeFile(join(tree.gitDir, 'locked'), '이동 금지');
	await expect(drop((await inspect()).token)).rejects.toThrow();
	expect(await readFile(join(tree.root, 'deck'), 'utf8')).toBe('방금 변경');
	expect(dropPending(live, name)).toBe(false);
	expect(await git('for-each-ref', 'refs/hub/trash')).toBe('');
	expect(events).toEqual(['pause topic', 'track topic', 'pause topic', 'track topic']);
});

it('이동 전 종료는 원래 감시를 복원하고 이동 도중의 역방향 등록 중단은 그 실험만 고쳐 보관한다', async () => {
	const { tree, live, ports, name, events, inspect, drop, restart, git } = await setup();
	const pointer = join(tree.gitDir, 'gitdir');
	const original = await readFile(pointer);
	ports.progress = async (at) => {
		if (at === 'recorded') throw new Error('중단');
	};
	await expect(drop((await inspect()).token)).rejects.toThrow('중단');
	expect(dropPending(live, name)).toBe(true);
	expect(await restart()).toEqual({ pending: [], archived: [] });
	expect(events).toEqual(['pause topic', 'track topic']);
	ports.progress = async (at) => {
		if (at !== 'moved') return;
		await writeFile(pointer, original);
		throw new Error('중단');
	};
	await expect(drop((await inspect()).token)).rejects.toThrow('중단');
	const result = await restart();
	expect(result.pending).toEqual([]);
	expect(await git('show', result.archived[0].ref + ':deck')).toBe('처음');
});

it('이동부터 등록 해제까지 매 단계에서 거듭 끊겨도 한 번만 보관하고 다른 실험은 그대로 둔다', async () => {
	const { tree, live, owner, ports, name, events, inspect, drop, restart, git } = await setup();
	const other = await inWriteQueue(() => owner.take(live, 'other'));
	if ('message' in other) throw new Error(other.message);
	await writeFile(join(other.root, 'deck'), '다른 실험');
	await writeFile(join(tree.root, 'deck'), '보관할 내용');
	const before = await git('rev-parse', name);
	const steps = ['moved', 'candidate', 'published', 'verified', 'removed', 'branch', 'owner'];
	let last = '';
	let archive = '';
	ports.progress = async (at, moved, ref) => {
		if (at !== steps[0]) return;
		archive = ref;
		last = at;
		steps.shift();
		throw new Error('중단');
	};
	await expect(drop((await inspect()).token)).rejects.toThrow('중단');
	expect(last).toBe('moved');
	for (const stage of steps.slice()) {
		expect(protectedDropRefs(live)).toEqual(new Set([archive]));
		expect(await restart()).toEqual({ pending: [name], archived: [] });
		expect(last).toBe(stage);
	}
	const result = await restart();
	expect(result.pending).toEqual([]);
	expect(result.archived).toMatchObject([{ name, ref: archive, archivedAt: now }]);
	expect(await git('rev-parse', archive + '^')).toBe(before);
	expect(await git('show', archive + ':deck')).toBe('보관할 내용');
	expect(await git('for-each-ref', '--format=%(refname)', 'refs/hub/trash')).toBe(archive);
	expect(await restart()).toEqual({ pending: [], archived: [] });
	expect(await readFile(join(other.root, 'deck'), 'utf8')).toBe('다른 실험');
	expect(events).toEqual(['pause topic', 'forget topic']);
});

it('보관 중 두 번 더 편집해도 마지막 본문, 처음으로 되돌린 파일, 앞선 보관분까지 남긴다', async () => {
	const { ports, inspect, drop, git, tree } = await setup();
	await writeFile(join(tree.root, 'deck'), '첫째');
	let attempt = 0;
	ports.progress = async (at, moved) => {
		if (at !== 'verified') return;
		attempt++;
		if (attempt === 1) {
			await writeFile(join(moved, 'deck'), '둘째');
			await writeFile(join(moved, 'memo'), '추가');
		} else if (attempt === 2) {
			await writeFile(join(moved, 'deck'), '처음');
			await writeFile(join(moved, 'memo'), '마지막');
		}
	};
	const result = await drop((await inspect()).token);
	expect(attempt).toBe(3);
	expect(await git('show', result.ref + ':deck')).toBe('처음');
	expect(await git('show', result.ref + ':memo')).toBe('마지막');
	expect(await git('show', result.ref + '^:deck')).toBe('둘째');
	expect(await git('show', result.ref + '^^:deck')).toBe('첫째');
});

it('세 번 연속으로 달라지면 재시작해도 폴더와 보관 ref를 지우지 않는다', async () => {
	const { ports, name, live, git, inspect, drop, restart, events } = await setup();
	let attempt = 0;
	let path = '';
	let ref = '';
	ports.progress = async (at, moved, archive) => {
		if (at !== 'published') return;
		ref = archive;
		path = join(moved, 'deck');
		await writeFile(path, String(++attempt));
	};
	await expect(drop((await inspect()).token)).rejects.toThrow(/세 번/);
	expect(await restart()).toEqual({ pending: [name], archived: [] });
	expect(attempt).toBe(3);
	expect(protectedDropRefs(live)).toEqual(new Set([ref]));
	expect(await readFile(path, 'utf8')).toBe('3');
	expect(await git('show', ref + ':deck')).toBe('2');
	expect(await git('show', ref + '^:deck')).toBe('1');
	expect(await git('show', name + ':deck')).toBe('처음');
	expect(events).toEqual(['pause topic']);
});

it.each(['ref', 'branch', 'path', 'moved-only', 'journal', 'registration', 'nested', 'blob'])('보관 직후 %s 변경을 발견하면 폴더와 남은 증거를 보존한다', async (change) => {
	const { ports, tree, name, live, git, inspect, drop, restart } = await setup();
	let path = '';
	let ref = '';
	const head = await git('rev-parse', name);
	const main = await git('rev-parse', 'main');
	ports.progress = async (at, moved, archive) => {
		if (at !== 'verified') return;
		ref = archive;
		path = moved;
		if (change === 'ref') await git('update-ref', ref, main);
		if (change === 'branch') await git('update-ref', 'refs/heads/' + name, main);
		if (change === 'registration') await writeFile(join(live.commonDir, 'presentation-hub-experiments', name), '{}');
		if (change === 'journal') await writeFile(join(live.commonDir, 'presentation-hub-drops', name), '{}');
		if (change === 'blob') {
			const oid = await git('rev-parse', archive + ':memo');
			const other = await git('rev-parse', 'main:deck');
			const object = (name: string) => join(live.commonDir, 'objects', name.slice(0, 2), name.slice(2));
			await chmod(object(oid), 0o600);
			await copyFile(object(other), object(oid));
		}
		if (change === 'path' || change === 'moved-only') {
			path = moved + '-elsewhere';
			await rename(moved, path);
			if (change === 'path') await symlink(path, moved);
		}
		if (change === 'nested') {
			await mkdir(join(moved, 'data.cache'));
			await writeFile(join(moved, 'data.cache', '.git'), '다른 작업 공간');
		}
	};
	await writeFile(join(tree.root, 'memo'), '보관');
	await expect(drop((await inspect()).token)).rejects.toThrow();
	ports.progress = undefined;
	expect(await restart()).toEqual({ pending: [name], archived: [] });
	expect(await readFile(join(path, 'deck'), 'utf8')).toBe('처음');
	expect(await git('rev-parse', name)).toBe(change === 'branch' ? main : head);
	expect(await git('rev-parse', 'main')).toBe(main);
	expect(dropPending(live, tree.name)).toBe(true);
	if (change === 'journal') expect(() => protectedDropRefs(live)).toThrow();
	else expect(protectedDropRefs(live)).toEqual(new Set([ref]));
	if (change === 'ref') expect(await git('rev-parse', ref)).toBe(main);
	else expect(await git('rev-parse', ref + '^')).toBe(head);
});

it.each(['work.git', 'notes', 'broken', 'cased'])('무시된 폴더의 bare 저장소 %s를 미리보기부터 알리고 밖으로 옮긴 뒤에만 버린다', async (folder) => {
	const { dir, tree, live, name, ports, events, inspect, drop } = await setup();
	const { token } = await inspect();
	const { nested, commit } = await independent(tree.root, folder);
	// HEAD를 잃어 Git이 열지 못하는 저장소에도 커밋은 남아 있다.
	if (folder === 'broken') await unlink(join(nested, 'HEAD'));
	// 대소문자를 구분하지 않는 디스크에서는 이름이 달라도 Git이 같은 저장소로 연다.
	if (folder === 'cased') await rename(join(nested, 'objects'), join(nested, 'Objects'));
	await expect(inspect()).rejects.toThrow('data.cache/' + folder);
	await expect(drop(token)).rejects.toThrow('data.cache/' + folder);
	expect(dropPending(live, name)).toBe(false);
	expect(events).toEqual([]);
	const outside = join(dir, folder);
	await rename(nested, outside);
	const { pause } = ports;
	ports.pause = async (tree) => {
		await pause(tree);
		await independent(tree.root, 'late');
	};
	await expect(drop((await inspect()).token)).rejects.toThrow('data.cache/late');
	expect(events).toEqual(['pause topic', 'track topic']);
	ports.pause = pause;
	await rename(join(tree.root, 'data.cache/late'), join(dir, 'late'));
	expect((await drop((await inspect()).token)).name).toBe(name);
	if (folder === 'cased') await rename(join(outside, 'Objects'), join(outside, 'objects'));
	if (folder !== 'broken') expect(await gitText(outside, ['rev-parse', 'main'])).toBe(commit);
});

it('이동한 뒤 생긴 bare 저장소도 삭제 직전에 찾고 밖으로 옮긴 다음 재시작하면 보관을 마친다', async () => {
	const { dir, live, name, ports, inspect, drop, restart } = await setup();
	let made: Awaited<ReturnType<typeof independent>> | undefined;
	ports.progress = async (at, moved) => {
		if (at === 'verified') made ??= await independent(moved, 'notes');
	};
	await expect(drop((await inspect()).token)).rejects.toThrow('data.cache/notes');
	if (!made) throw new Error('저장소를 만들기 전에 멈췄다');
	expect(await restart()).toEqual({ pending: [name], archived: [] });
	expect(await pendingReason(live, name)).toMatch(/\.hub-drop-[a-f0-9]{32}.*data\.cache\/notes.*다시 시작/);
	expect(await gitText(made.nested, ['rev-parse', 'main'])).toBe(made.commit);
	await rename(made.nested, join(dir, 'notes'));
	expect(await pendingReason(live, name)).toBe(null);
	expect((await restart()).archived).toMatchObject([{ name }]);
	expect(dropPending(live, name)).toBe(false);
	expect(await gitText(join(dir, 'notes'), ['rev-parse', 'main'])).toBe(made.commit);
});

it('삭제를 시작한 뒤 사라진 파일을 새 편집으로 커밋하지 않는다', async () => {
	const { tree, ports, live, name, inspect, drop, restart, git } = await setup();
	const lock = join(tree.gitDir, 'locked');
	let path = '';
	let ref = '';
	ports.progress = async (at, moved, archive) => {
		if (at !== 'verified') return;
		path = moved;
		ref = archive;
		await writeFile(lock, '삭제 직전 작업 공간을 잠금');
	};
	await expect(drop((await inspect()).token)).rejects.toThrow();
	const initial = await git('rev-parse', ref);
	ports.progress = undefined;
	await unlink(lock);
	await unlink(join(path, 'deck'));
	expect(await restart()).toEqual({ pending: [name], archived: [] });
	expect(await git('rev-parse', ref)).toBe(initial);
	expect(await git('show', ref + ':deck')).toBe('처음');
	expect(protectedDropRefs(live)).toEqual(new Set([ref]));
	expect(await readFile(join(path, 'delete'), 'utf8')).toBe('삭제할 파일');
});

it('관리 등록이 없는 작업 공간에는 새 표시를 설치하지 않고 이동도 시작하지 않는다', async () => {
	const { tree, live, name, events, inspect, drop } = await setup();
	const { token } = await inspect();
	const marker = join(tree.gitDir, 'presentation-hub-writer');
	await unlink(join(live.commonDir, 'presentation-hub-experiments', name));
	await unlink(marker);
	await expect(drop(token)).rejects.toThrow();
	await expect(readFile(marker)).rejects.toMatchObject({ code: 'ENOENT' });
	expect(await readFile(join(tree.root, 'deck'), 'utf8')).toBe('처음');
	expect(events).toEqual([]);
});

it.each([
	['닫지 않은 선언', '{"half":'],
	['잠금 파일과 다른 선언', JSON.stringify({ private: true, dependencies: { 'd3-interpolate': '3.0.1' } })]
])('편집 도중의 package.json(%s)도 원문 그대로 되살려 이어받고 다시 복원해도 그 뒤의 편집을 덮지 않는다', async (_, manifest) => {
	vi.stubEnv('pnpm_config_offline', 'true');
	const { hubRoot, tree, live, name, ports, inspect, drop } = await setup();
	const file = join(tree.root, 'package.json');
	await copyFile(join(HUB, 'examples/content/pnpm-lock.yaml'), join(tree.root, 'pnpm-lock.yaml'));
	await writeFile(file, manifest);
	const { ref, commit } = await drop((await inspect()).token);
	const installs: boolean[] = [];
	const owner = createExperimentOwner(hubRoot, {
		readCheckout, resolving: async () => false,
		prepare: async (root) => {
			const installed = (await ensureInstalled(root, root, quietLog, true)) === null;
			installs.push(installed);
			return installed;
		}
	});
	const restore = () => inWriteQueue(() => restoreDrop(live, ref, commit, { ...ports, createShared: owner.createShared }));
	expect((await restore()).owner).toBe('hub');
	expect(installs).toEqual([false]);
	expect(await readFile(file, 'utf8')).toBe(manifest);
	expect(await gitText(tree.root, ['status', '--porcelain'])).toBe('');
	expect(await inWriteQueue(() => owner.take(live, name))).toMatchObject({ name, owner: 'files' });
	await writeFile(file, '{"private":true}');
	await expect(restore()).rejects.toThrow();
	expect(await readFile(file, 'utf8')).toBe('{"private":true}');
	expect((await inspect()).changes).toEqual(['package.json']);
});

it.runIf(process.platform === 'darwin')('실험 폴더를 옮긴 뒤 재시동해도 옛 보관 기록과 등록으로 원문을 한 번만 보관한다', async () => {
	const { tree, live, ports, name, inspect, drop, restart, git } = await setup();
	ports.progress = async (at) => { if (at === 'moved') throw new Error('중단'); };
	await expect(drop((await inspect()).token)).rejects.toThrow('중단');
	const path = join(live.commonDir, 'presentation-hub-drops', name);
	const registration = join(live.commonDir, 'presentation-hub-experiments', name);
	const dev = statSync(live.root, { bigint: true }).dev;
	const old = async (file: string) => (await readFile(file, 'utf8')).replaceAll(dev + ':', (dev + 1n) + ':');
	const { record } = JSON.parse(await old(path));
	const check = createHash('sha256').update([live.commonDir, live.root, JSON.stringify(record)].join('\0')).digest('hex');
	await writeFile(path, JSON.stringify({ check, record }));
	await writeFile(registration, await old(registration));
	for (const dir of [live.gitDir, tree.gitDir]) await unlink(join(dir, 'hub-location.json'));
	const result = await restart();
	expect(result.pending).toEqual([]);
	expect(result.archived).toHaveLength(1);
	expect(await git('show', result.archived[0].ref + ':deck')).toBe('처음');
});
