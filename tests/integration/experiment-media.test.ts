/** 합성 Git의 실제 작업 사본에서 CLI와 서버가 원문과 커밋을 분리해 다루는 경계를 확인한다. */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { link, mkdir, readFile, readdir, stat, symlink, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import sharp from 'sharp';
import { afterEach, expect, it, vi } from 'vitest';
import { gitText } from '../../src/platform/git.server.ts';
import { inWriteQueue } from '../../src/platform/write-queue.server.ts';
import { commandCheckout } from '../../src/slices/content-landing/command-checkout.server.ts';
import {
	addExperimentMedia, mediaPending, runExperimentMedia, type ExperimentMediaPorts, type MediaClientPorts,
	type MediaCommand, type PreparedMedia
} from '../../src/slices/content-landing/experiment-media.server.ts';
import { createExperimentOwner } from '../../src/slices/content-landing/experiment-owner.server.ts';
import { saveExperiment } from '../../src/slices/content-landing/experiment-save.server.ts';
import { prepareWriter } from '../../src/slices/content-landing/index.server.ts';
import { prepareExperimentMedia, verifyExperimentMedia } from '../../src/slices/media/experiment.server.ts';
import { ENCODING } from '../../src/slices/media/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { quietLog, tempDir } from '../helpers/build.ts';
import { clip, deviceMedia, metaPath, objectAt, rewrapped, sha256 } from '../helpers/media-add.ts';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
	vi.unstubAllEnvs();
	for (const cleanup of cleanups.splice(0)) await cleanup();
});

/** 실험 생성·재조회·커밋과 바이트 처리는 모두 실제 경로다. 감시 중단은 서버 조립부의 포트에서 관찰한다. */
async function setup(format = 'sha1') {
	const { dir, cleanup } = await tempDir('ph-media-experiment-');
	cleanups.push(cleanup);
	vi.stubEnv('HOME', dir);
	vi.stubEnv('XDG_CONFIG_HOME', dir);
	const hubRoot = join(dir, 'hub');
	const root = join(dir, 'live');
	for (const folder of [hubRoot, root]) {
		await mkdir(folder);
		await gitText(folder, ['init', '-b', 'main', '--object-format=' + format]);
		await writeFile(join(folder, 'readme'), 'start');
		await gitText(folder, ['add', 'readme']);
		await gitText(folder, ['commit', '-m', 'start']);
	}
	for (const name of ['skills', 'node_modules/@presentation-hub/scene-kit', 'node_modules/svelte']) {
		await mkdir(join(hubRoot, name), { recursive: true });
	}
	const target = await prepareWriter({ hubRoot, contentRoot: root }, { readCheckout });
	if ('message' in target) throw new Error(target.message);
	const live = target;
	const owner = () => createExperimentOwner(hubRoot, { readCheckout, prepare: async () => true, resolving: async () => false });
	const stopped = new Set<string>();
	const verifyMediaAdd: ExperimentMediaPorts['verifyMediaAdd'] = (root, plan) => verifyExperimentMedia(root, plan, readCheckout);
	const request = (command: MediaCommand, change: Partial<ExperimentMediaPorts> = {}) =>
		inWriteQueue(() => runExperimentMedia(live, command, {
			byName: owner().byName, recover: async () => null, verifyMediaAdd,
			pause: async ({ name }) => { stopped.add(name); },
			track: async ({ name }) => { stopped.delete(name); },
			...change
		}));
	const prepare: MediaClientPorts['prepare'] = (contentDir, files, report) =>
		prepareExperimentMedia({ contentDir, hubRoot, files, encoding: ENCODING }, { readCheckout, report });

	/** 격리된 실험마다 자기 HEAD로 명령을 시작한다. */
	async function open(name: string, writer: 'files' | 'hub' = 'files') {
		const tree = await inWriteQueue(() => owner().take(live, name, writer));
		if ('message' in tree) throw new Error(tree.message);
		const here = async () => {
			const checkout = await commandCheckout(tree.root, process.env);
			if (!checkout) throw new Error('사본이 없다.');
			return checkout;
		};
		const add = async (files: string[], ports: Partial<MediaClientPorts> = {}) =>
			addExperimentMedia(await here(), files, { request, prepare, report: quietLog, ...ports });
		const git = (...args: string[]) => gitText(tree.root, args);
		const file = (path: string) => join(tree.root, path);
		return { tree, file, here, add, git, seed: await git('rev-parse', 'HEAD') };
	}

	const image = await sharp({ create: { width: 4, height: 4, channels: 3, background: 'blue' } }).png().toBuffer();
	const source = join(dir, '첫 사진.png');
	await writeFile(source, image);
	return { dir, hubRoot, live, owner, stopped, request, prepare, open, image, source, media: deviceMedia(root), hash: sha256(image) };
}

it('그림을 인코딩하는 중에 쓴 덱과 메타·관계를 함께 커밋하고 원래 이름은 메시지에만 둔다', async () => {
	const { open, request, stopped, media, image, hash, source } = await setup();
	const { tree, file, git, add, seed } = await open('draft');
	const deck = file('decks/test/deck.json');
	await mkdir(dirname(deck), { recursive: true });
	const stored = await add([source], {
		request: async (command) => {
			const result = await request(command);
			if (command.action === 'media-plan') {
				expect(stopped.has(tree.name) && mediaPending(tree)).toBe(true);
				expect(existsSync(file('media'))).toBe(false);
				expect(await readFile(objectAt(media, hash))).toEqual(image);
				await writeFile(deck, JSON.stringify({ ref: 'media:' + hash }));
			}
			return result;
		}
	});
	expect(stored.added).toEqual([{ name: '첫 사진.png', ref: 'media:' + hash, type: 'image/png', size: image.length }]);
	expect(await git('rev-parse', 'HEAD')).toBe(stored.commit);
	expect(await git('rev-parse', 'HEAD^')).toBe(seed);
	expect(await git('show', 'HEAD:decks/test/deck.json')).toContain(hash);
	expect(await git('log', '-1', '--format=%B')).toContain('첫 사진.png');
	expect(await git('show', 'HEAD:' + metaPath(hash))).toBe(JSON.stringify({ sha256: hash, size: image.length, type: 'image/png' }, null, '\t'));
	const names = await git('ls-tree', '--name-only', '-r', 'HEAD', '--', 'media');
	expect(names.split('\n')).toHaveLength(5);
	expect(names).toContain(hash + '/webp.v1.');
	expect(names).toContain(hash + '/avif.v1.');
	expect(await git('status', '--porcelain')).toBe('');
	expect(existsSync(file('media/objects'))).toBe(false);
	expect(mediaPending(tree) || stopped.has(tree.name)).toBe(false);
});

it('별도 실험에 같은 바이트를 다른 이름으로 넣고 다시 시도해도 기기에는 한 벌이고 두 트리를 합칠 수 있다', async () => {
	const { dir, open, source, media, image, hash } = await setup('sha256');
	const second = join(dir, 'second.dat');
	await writeFile(second, image);
	const a = await open('first');
	const b = await open('second');
	const first = await a.add([source, second]);
	const stamp = await stat(objectAt(media, hash));
	const other = await b.add([second]);
	expect(first.added.map((item) => item.ref)).toEqual([other.added[0].ref, other.added[0].ref]);
	expect((await stat(objectAt(media, hash))).ino).toBe(stamp.ino);
	expect((await b.add([source])).commit).toBe(other.commit);
	expect(await b.git('log', '-1', '--format=%B')).toContain('second.dat');
	expect(await b.git('diff', '--name-only', first.commit, other.commit)).toBe('');
	expect(await b.git('merge-tree', '--write-tree', first.commit, other.commit)).toBe(await b.git('rev-parse', 'HEAD^{tree}'));
});

it('두 영상의 포스터가 같으면 원본별로 관계를 남기고 더 높은 정책 판을 같은 브랜치에 더한다', async () => {
	const { dir, open, hubRoot, media } = await setup();
	const video = await clip(dir, ['blue', 'red']);
	const other = await rewrapped(dir, video);
	const files = [join(dir, 'one.mp4'), join(dir, 'two.mov')];
	await writeFile(files[0], video);
	await writeFile(files[1], other);
	const { file, add, git } = await open('video');
	const first = await add(files);
	const [one, two] = [video, other].map((bytes) => file('media/derived/' + sha256(bytes)));
	const names = await readdir(one);
	const poster = names.find((name) => name.startsWith('poster.v1.'));
	expect(poster).toBeDefined();
	expect(await readdir(two)).toContain(poster);
	expect(await readFile(objectAt(media, String(poster).split('.')[2]))).toMatchObject({ 0: 255, 1: 216 });
	const next = await add(files, {
		prepare: (contentDir, files, report) =>
			prepareExperimentMedia({ contentDir, hubRoot, files, encoding: { ...ENCODING, version: 2 } }, { readCheckout, report })
	});
	expect(next.commit).not.toBe(first.commit);
	expect(await git('rev-parse', 'HEAD^')).toBe(first.commit);
	for (const path of [one, two]) {
		expect((await readdir(path)).map((item) => item.split('.').slice(0, 2).join('.')).sort()).toEqual([
			'play.v1', 'play.v2', 'poster.v1', 'poster.v2'
		]);
	}
});

it('다른 리포·커밋·작업자·충돌 중인 실험·직접 만든 워크트리는 매체를 넣기 전에 거절한다', async () => {
	const { dir, open, live, source, request, media } = await setup();
	const { tree, here, file } = await open('draft');
	const current = await here();
	const base: MediaCommand = { action: 'media-begin', token: 'b'.repeat(32), branch: tree.branch, checkout: current.checkout };
	for (const checkout of [
		{ ...base.checkout, repository: '0'.repeat(64) }, { ...base.checkout, commit: 'e'.repeat(40) }
	]) await expect(request({ ...base, checkout })).rejects.toThrow(/사본/);
	await expect(request(base, { recover: async () => ({ active: true, problem: null }) })).rejects.toThrow(/사본/);
	const managed = await open('owned', 'hub');
	await expect(managed.add([source])).rejects.toThrow(/사본/);
	const other = join(dir, 'manual');
	await gitText(live.root, ['worktree', 'add', '-b', 'manual', other]);
	const outside = await commandCheckout(other, process.env);
	if (!outside) throw new Error('직접 만든 사본이 없다.');
	await expect(request({ ...base, branch: outside.branch, checkout: outside.checkout })).rejects.toThrow(/사본/);
	for (const copy of [tree, managed.tree, outside]) expect(mediaPending(copy)).toBe(false);
	for (const path of [media, file('media'), managed.file('media'), join(other, 'media')]) expect(existsSync(path)).toBe(false);
});

it('매체 감시를 멈추는 동안 실험을 인계하면 이전 파일 편집자의 작업 기록은 만들지 않는다', async () => {
	const { open, live, owner, request } = await setup();
	const { tree, here, seed, git } = await open('draft');
	const { branch, checkout } = await here();
	const result = request({ action: 'media-begin', branch, checkout, token: 'a'.repeat(32) }, {
		pause: async () => {
			const handed = await owner().take(live, branch, 'hub');
			if ('message' in handed) throw new Error(handed.message);
		}
	});
	await expect(result).rejects.toThrow();
	expect(await inWriteQueue(() => owner().byName(live, branch))).toMatchObject({ owner: 'hub' });
	expect(mediaPending(tree)).toBe(false);
	expect(await git('rev-parse', 'HEAD')).toBe(seed);
});

it('매체 감시를 멈추는 동안 실험에 원문 복구 폴더가 생기면 매체 추가를 시작하지 않는다', async () => {
	const { open, request } = await setup();
	const { tree, here } = await open('draft');
	const { branch, checkout } = await here();
	const restore = join(tree.gitDir, 'hub-restore');
	await expect(request({ action: 'media-begin', branch, checkout, token: 'e'.repeat(32) }, {
		pause: async () => { await mkdir(restore); }
	})).rejects.toThrow();
	expect((await stat(restore)).isDirectory()).toBe(true);
	expect(mediaPending(tree)).toBe(false);
});

it('매체 검증 중 훅 경로가 바뀌면 처음 기록을 유지하고 기존 권한을 복원한 뒤에만 이어간다', async () => {
	const { open, request, prepare, source, stopped } = await setup();
	const { add, tree, here, git, seed, file } = await open('draft');
	const { branch, checkout } = await here();
	const base = { branch, checkout, token: 'c'.repeat(32) };
	await request({ ...base, action: 'media-begin' });
	const path = join(tree.gitDir, 'hub-media-add.json');
	const prior = await readFile(path);
	const plan = JSON.stringify(await prepare(tree.root, [source], quietLog));
	await expect(request({ ...base, action: 'media-plan', plan }, {
		verifyMediaAdd: async (root, value) => {
			await verifyExperimentMedia(root, value, readCheckout);
			await git('config', '--local', 'core.hooksPath', 'changed-hooks');
		}
	})).rejects.toThrow(/core.hooksPath/);
	expect(await git('rev-parse', 'HEAD')).toBe(seed);
	expect(await readFile(path)).toEqual(prior);
	expect(stopped.has(branch)).toBe(true);
	expect(existsSync(file('media'))).toBe(false);
	await git('config', '--local', '--unset', 'core.hooksPath');
	const saved = await add([source]);
	expect(await git('rev-parse', 'HEAD')).toBe(saved.commit);
	expect(await git('rev-parse', 'HEAD^')).toBe(seed);
	expect(mediaPending(tree) || stopped.has(branch)).toBe(false);
});

it('있던 메타 파일을 바꾸거나 링크를 따라가지 않고 준비 단계 취소 뒤 감시를 재개한다', async () => {
	const { dir, open, source, hash, stopped } = await setup();
	const { tree, file, add, seed, git } = await open('draft');
	const target = file(metaPath(hash));
	await mkdir(dirname(target), { recursive: true });
	await writeFile(target, '기존 파일');
	await expect(add([source])).rejects.toThrow(/메타/);
	expect(await readFile(target, 'utf8')).toBe('기존 파일');
	await unlink(target);
	const outside = join(dir, 'other');
	await writeFile(outside, '링크 대상');
	await symlink(outside, target);
	await expect(add([source])).rejects.toThrow(/메타/);
	expect(await readFile(outside, 'utf8')).toBe('링크 대상');
	expect(await git('rev-parse', 'HEAD')).toBe(seed);
	expect(mediaPending(tree) || stopped.has(tree.name)).toBe(false);
});

it('한 실험의 이전 준비가 늦게 끝나도 새 요청의 기록을 취소하지 못하며, 다른 실험에는 영향을 주지 않는다', async () => {
	const { open, source, request, prepare, stopped } = await setup();
	const a = await open('first');
	const b = await open('second');
	const first = await a.here();
	const base = { branch: first.branch, checkout: first.checkout, token: 'c'.repeat(32) };
	await expect(a.add([source], {
		prepare: async (...args) => {
			await request({ ...base, action: 'media-begin' });
			return prepare(...args);
		}
	})).rejects.toThrow(/매체/);
	expect(mediaPending(a.tree) && stopped.has('first')).toBe(true);
	expect((await b.add([source])).commit).not.toBe(b.seed);
	expect(existsSync(a.file('media'))).toBe(false);
	await request({ ...base, action: 'media-cancel' });
	expect(mediaPending(a.tree) || stopped.size > 0).toBe(false);
});

it('확정 응답이 사라지고 일부만 놓인 뒤 서버를 다시 열어도 같은 입력으로만 이어서 한 번 저장한다', async () => {
	const { dir, open, source, request, stopped, image, hash } = await setup();
	const { tree, file, add, git, seed } = await open('draft');
	const attempts: MediaCommand[] = [];
	await expect(add([source], {
		request: async (command) => {
			const response = await request(command);
			if (command.action === 'media-plan') {
				attempts.push(command);
				throw new Error('응답 분실');
			}
			return response;
		}
	})).rejects.toThrow('응답 분실');
	expect(existsSync(file('media'))).toBe(false);
	expect(mediaPending(tree) && stopped.has(tree.name)).toBe(true);
	const first = file(metaPath(hash));
	await mkdir(dirname(first), { recursive: true });
	await writeFile(first, JSON.stringify({ sha256: hash, size: image.length, type: 'image/png' }, null, '\t') + '\n');
	const stamp = await stat(first);
	const { token, branch, checkout } = attempts[0];
	// 같은 계획으로 재개할 때에도 감시를 멈춘 사이 회수된 허가를 다시 검사한다.
	const journal = join(tree.gitDir, 'hub-media-add.json');
	const sealed = await readFile(journal);
	await expect(request({ token, branch, checkout, action: 'media-begin' }, {
		pause: async () => { await git('config', '--local', 'core.hooksPath', 'changed-hooks'); }
	})).rejects.toThrow(/core.hooksPath/);
	expect(await readFile(journal)).toEqual(sealed);
	await git('config', '--local', '--unset', 'core.hooksPath');
	await expect(request({ token, branch, checkout, action: 'media-finish' })).rejects.toThrow(/매체/);
	// 첫 번째 파일을 건 직후 종료된 CLI의 임시 이름도 남는다.
	const key = createHash('sha256').update(metaPath(hash)).update('\0').update(await readFile(first)).digest('hex');
	const stage = join(tree.gitDir, 'hub-media-file-' + token + '-' + key);
	await link(first, stage);
	const other = join(dir, 'unrelated.png');
	await writeFile(other, image);
	await expect(add([other])).rejects.toThrow(/매체/);
	expect(await git('rev-parse', 'HEAD')).toBe(seed);
	expect(mediaPending(tree) && stopped.has(tree.name)).toBe(true);
	await add([source]);
	expect((await stat(first)).ino).toBe(stamp.ino);
	expect(existsSync(stage)).toBe(false);
	expect(await git('rev-parse', 'HEAD^')).toBe(seed);
	expect((await git('ls-tree', '-r', '--name-only', 'HEAD', '--', 'media')).split('\n')).toHaveLength(5);
	expect(mediaPending(tree) || stopped.has(tree.name)).toBe(false);
});

it('저장 스냅숏에서 사라진 관계를 거절하고 중단 기록으로 자동 저장을 막는다', async () => {
	const { open, request, source, stopped } = await setup();
	const { add, git, file, tree, seed } = await open('draft');
	const applied: PreparedMedia[] = [];
	await expect(add([source], {
		request: (command) => {
			if (command.action === 'media-plan') applied.push(JSON.parse(command.plan));
			return request(command, {
				verifyMediaAdd: async (root, plan) => {
					await verifyExperimentMedia(root, plan, readCheckout);
					if (command.action === 'media-finish') {
						const relation = plan.files.find((item) => item.path.includes('/webp.'));
						if (!relation) throw new Error('관계가 없다.');
						await unlink(file(relation.path));
					}
				}
			});
		}
	})).rejects.toThrow(/매체/);
	expect(applied[0].files.length).toBe(5);
	expect(await git('rev-parse', 'HEAD')).toBe(seed);
	expect(mediaPending(tree) && stopped.has(tree.name)).toBe(true);
	await add([source]);
	expect(await git('rev-parse', 'HEAD^')).toBe(seed);
});

it('저장 응답을 잃은 뒤에 다시 넣어도 같은 커밋을 유지한다', async () => {
	const { open, request, source } = await setup();
	const { add, tree, git, seed } = await open('draft');
	await expect(add([source], {
		request: async (command) => {
			const result = await request(command);
			if (command.action === 'media-finish') throw new Error('응답 분실');
			return result;
		}
	})).rejects.toThrow('응답 분실');
	const head = await git('rev-parse', 'HEAD');
	expect(await git('rev-parse', 'HEAD^')).toBe(seed);
	expect(mediaPending(tree)).toBe(false);
	expect((await add([source])).commit).toBe(head);
});

it.each([false, true])('브랜치 이동 직후 중단되면 커밋을 확인해 정리하고 그 뒤의 편집은 보존한다 (출처 %s)', async (withSource) => {
	const { open, source, image, hash } = await setup();
	const { add, tree, git, file } = await open('draft');
	const path = file(metaPath(hash));
	const raw = JSON.stringify({ sha256: hash, size: image.length, type: 'image/png', ...(withSource && { source: '제작자' }) }, null, '\t') + '\n';
	await mkdir(dirname(path), { recursive: true });
	await writeFile(path, raw);
	const seed = (await inWriteQueue(async () => saveExperiment(tree, await git('rev-parse', 'HEAD')))).head;
	// 합성 저장소 안에서만 ref를 옮긴 바로 그 순간에 index.lock이 생기게 한다.
	const hook = join(tree.commonDir, 'hooks/reference-transaction');
	await writeFile(hook, [
		'#!/bin/sh', 'test "$1" = committed || exit 0', 'dir=$(git rev-parse --absolute-git-dir) || exit 1',
		'test -f "$dir/hub-media-add.json" && touch "$dir/index.lock"', ''
	].join('\n'), { mode: 0o700 });
	await expect(add([source])).rejects.toThrow(/같은 파일로 hub media add를 다시 실행/);
	const head = await git('rev-parse', 'HEAD');
	expect(await git('rev-parse', 'HEAD^')).toBe(seed);
	expect(mediaPending(tree)).toBe(true);
	expect(await git('diff', '--cached')).not.toBe('');
	await unlink(hook);
	await unlink(join(tree.gitDir, 'index.lock'));
	// 기록의 커밋 이름만 맞고 목록이 오염된 경우 완료로 보지 않는다.
	const journal = join(tree.gitDir, 'hub-media-add.json');
	const original = await readFile(journal, 'utf8');
	const record: { plan: PreparedMedia } = JSON.parse(original);
	const entry = record.plan.files.find((item) => item.path === metaPath(hash));
	if (!entry) throw new Error('기록에 원본이 없습니다.');
	entry.text = JSON.stringify({ sha256: hash, size: image.length + 1, type: 'image/png' });
	const corrupted = JSON.stringify(record);
	await writeFile(journal, corrupted);
	await expect(add([source])).rejects.toThrow(/매체/);
	expect(await readFile(journal, 'utf8')).toBe(corrupted);
	expect(await readFile(path, 'utf8')).toBe(raw);
	await writeFile(journal, original);
	const edit = raw + '사용자 편집';
	await writeFile(path, edit);
	await expect(add([source])).rejects.toThrow(/메타/);
	expect(await readFile(path, 'utf8')).toBe(edit);
	expect(await git('rev-parse', 'HEAD')).toBe(head);
	expect(mediaPending(tree)).toBe(false);
	await writeFile(path, raw);
	expect((await add([source])).commit).toBe(head);
	expect(await git('diff', '--cached')).toBe('');
	expect(mediaPending(tree)).toBe(false);
	expect((await inWriteQueue(() => saveExperiment(tree, head))).paths).toEqual([]);
});

it('사용자가 지운 기존 메타 파일은 같은 그림을 다시 넣어도 복원하지 않는다', async () => {
	const { source, hash, open } = await setup();
	const { add, git, file, tree } = await open('draft');
	const original = await add([source]);
	await unlink(file(metaPath(hash)));
	await expect(add([source])).rejects.toThrow(/매체/);
	expect(existsSync(file(metaPath(hash)))).toBe(false);
	expect(await git('rev-parse', 'HEAD')).toBe(original.commit);
	expect(mediaPending(tree)).toBe(false);
});

it('Git이 무시하는 메타 파일이 있으면 아무것도 사본에 놓지 않고 끝낸다', async () => {
	const { source, open } = await setup();
	const { add, git, file, tree, seed } = await open('draft');
	await writeFile(file('.gitignore'), (await readFile(file('.gitignore'), 'utf8')) + 'media/derived/\n');
	await expect(add([source])).rejects.toThrow(/매체/);
	expect(existsSync(file('media'))).toBe(false);
	expect(await git('rev-parse', 'HEAD')).toBe(seed);
	expect(mediaPending(tree)).toBe(false);
});

it('서버는 바이트·원본·관계를 대조하고 누락, 임의 파일명, 원본에 없는 역할과 잘못된 형식을 거절한다', async () => {
	const { source, hash, open, prepare, media } = await setup();
	const { tree } = await open('draft');
	const plan = await prepare(tree.root, [source], quietLog);
	const verify = (copy: PreparedMedia) => verifyExperimentMedia(tree.root, copy, readCheckout);
	await verify(plan);
	const variants = [
		{ ...plan, files: plan.files.slice(1) },
		{ ...plan, files: plan.files.slice(0, -1) },
		{ ...plan, files: [...plan.files, plan.files[0]] },
		{ ...plan, files: plan.files.map((f) => ({ ...f, path: f.path.replace('/webp.', '/poster.') })) },
		{ ...plan, files: plan.files.map((f) => ({ ...f, path: f.path.replace('/webp.', '/avif.') })) },
		{ ...plan, files: plan.files.map((f) => ({ ...f, text: f.text + ' ' })) },
		{ ...plan, files: [{ path: source, text: '{}' }, ...plan.files] },
		{ ...plan, added: plan.added.map((a) => ({ ...a, size: a.size + 1 })) }
	];
	for (const copy of variants) await expect(verify(copy)).rejects.toThrow(/매체/);
	await writeFile(objectAt(media, hash), 'wrong bytes');
	await expect(verify(plan)).rejects.toThrow(/매체/);
	await unlink(objectAt(media, hash));
	await symlink(source, objectAt(media, hash));
	await expect(verify(plan)).rejects.toThrow(/매체/);
});

it('작업 시작 응답이 사라지면 취소하고 확정된 기록이 손상되면 그대로 보존한다', async () => {
	const { open, request, source, stopped } = await setup();
	const { add, tree, file, git, seed } = await open('draft');
	await expect(add([source], {
		request: async (command) => {
			const response = await request(command);
			if (command.action === 'media-begin') throw new Error('응답 분실');
			return response;
		}
	})).rejects.toThrow('응답 분실');
	expect(mediaPending(tree) || stopped.size > 0).toBe(false);
	const journal = join(tree.gitDir, 'hub-media-add.json');
	await writeFile(journal, '{');
	await expect(add([source])).rejects.toThrow(/기록/);
	expect(mediaPending(tree)).toBe(true);
	expect(await readFile(journal, 'utf8')).toBe('{');
	expect(existsSync(file('media'))).toBe(false);
	expect(await git('rev-parse', 'HEAD')).toBe(seed);
});
