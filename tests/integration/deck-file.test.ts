/** 명령이 덱 파일을 바꾸는 순간을 실제 Git 작업 사본에서 본다. 자동 저장은 Git에 보이는 파일을 언제든 커밋한다. */
import { execFileSync } from 'node:child_process';
import type * as Fs from 'node:fs';
import {
	chmodSync, existsSync, linkSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync
} from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { bindCheckout } from '../../src/slices/content-landing/checkout.server.ts';
import { placeDeckFolder, readDeckFile, replaceDeckFile } from '../../src/slices/content-landing/deck-file.server.ts';
import { tempDir } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';

/** 다 쓴 임시 파일의 이름을 바꾸기 바로 앞과 권한을 정하는 때에 끼어든다. */
const hooks = vi.hoisted(() => {
	const none: { rename?: (from: string) => void; chmod?: () => void; device?: string } = {};
	return { now: none };
});
vi.mock('node:fs', async (original) => {
	const fs = await original<typeof Fs>();
	return {
		...fs,
		renameSync(from: string, to: string) {
			hooks.now.rename?.(from);
			fs.renameSync(from, to);
		},
		fchmodSync(fd: number, mode: number) {
			hooks.now.chmod?.();
			fs.fchmodSync(fd, mode);
		},
		lstatSync(...args: Parameters<typeof Fs.lstatSync>) {
			const stat = fs.lstatSync(...args);
			// 체크아웃을 대조하는 읽기는 bigint로 묻는다.
			return stat && args.length === 1 && args[0] === hooks.now.device ? Object.assign(Object.create(stat), { dev: -1 }) : stat;
		}
	};
});
beforeEach(() => { hooks.now = {}; });

const bytes = (text: string) => new TextEncoder().encode(text);
const old = '{"제목":"앞"}\n';
const next = '{"제목":"뒤"}\n';

async function checkout() {
	const { dir, cleanup } = await tempDir('ph-deck-file-');
	onTestFinished(cleanup);
	const live = join(dir, 'live');
	const root = join(dir, 'paper');
	await mkdir(join(live, 'decks/book'), { recursive: true });
	await writeFile(join(live, 'decks/book/deck.json'), old);
	const git = gitIn(live);
	await git('init', '-q', '-b', 'main');
	await git('add', '-A');
	await git('commit', '-qm', 'seed');
	await git('worktree', 'add', '-q', '-b', 'paper', root);
	const gitDir = (await gitIn(root)('rev-parse', '--absolute-git-dir')).trim();
	/** 허브의 소유 등록이다. 명령은 원문이 그대로인지만 본다. */
	const registry = join(live, '.git/presentation-hub-experiments/paper');
	await mkdir(join(live, '.git/presentation-hub-experiments'));
	await writeFile(registry, 'files');
	const site = { ...await bindCheckout({ root, commonDir: join(live, '.git'), gitDir, branch: 'paper' }), registration: 'files' };
	const file = join(root, 'decks/book/deck.json');
	/** 자동 저장이 커밋할 파일의 목록이다. */
	const visible = () => execFileSync('git', ['-C', root, 'status', '--porcelain', '-uall'], { encoding: 'utf8' });
	const pending = () => readdirSync(gitDir).filter((name) => name.startsWith('hub-pending-'));
	return { site, root, gitDir, file, registry, visible, pending };
}

it('임시 파일은 이름을 바꾸기 직전까지 Git에 보이지 않고, 바꾼 뒤에도 권한이 그대로다', async () => {
	const { site, file, gitDir, visible, pending } = await checkout();
	chmodSync(file, 0o750);
	const before = visible();
	const seen: unknown[] = [];
	hooks.now.rename = (from) => seen.push([from.startsWith(gitDir), readFileSync(from, 'utf8'), readFileSync(file, 'utf8'), visible()]);
	expect(readDeckFile(site, 'book')).toEqual(Buffer.from(old));
	replaceDeckFile(site, 'book', bytes(old), bytes(next));
	expect(seen).toEqual([[true, next, old, before]]);
	expect(readFileSync(file, 'utf8')).toBe(next);
	expect(lstatSync(file).mode & 0o777).toBe(0o750);
	expect(pending()).toEqual([]);
});

it('읽은 뒤 바뀐 덱은 쓰기 시작한 뒤에 바뀌었어도 덮지 않는다', async () => {
	const { site, file, pending } = await checkout();
	const edited = '{"제목":"다른 편집"}\n';
	hooks.now.chmod = () => writeFileSync(file, edited);
	expect(() => replaceDeckFile(site, 'book', bytes(old), bytes(next))).toThrow('그사이');
	expect(readFileSync(file, 'utf8')).toBe(edited);
	hooks.now = {};
	expect(() => replaceDeckFile(site, 'book', bytes(old), bytes(next))).toThrow('그사이');
	expect(readFileSync(file, 'utf8')).toBe(edited);
	unlinkSync(file);
	expect(() => replaceDeckFile(site, 'book', bytes(old), bytes(next))).toThrow('그사이');
	expect(existsSync(file)).toBe(false);
	expect(pending()).toEqual([]);
});

it('링크인 덱 파일과 폴더, 하드 링크에는 쓰지 않는다', async () => {
	const { site, root, file } = await checkout();
	const outside = join(root, '..', 'outside.json');
	const write = () => replaceDeckFile(site, 'book', bytes(old), bytes(next));
	linkSync(file, outside);
	expect(write).toThrow('링크');
	unlinkSync(file);
	symlinkSync(outside, file);
	expect(write).toThrow('링크');
	expect(() => readDeckFile(site, 'book')).toThrow('링크');
	unlinkSync(file);
	renameSync(join(root, 'decks/book'), join(root, 'real'));
	writeFileSync(join(root, 'real/deck.json'), old);
	symlinkSync(join(root, 'real'), join(root, 'decks/book'));
	expect(write).toThrow('달라졌습니다');
	for (const path of [outside, join(root, 'real/deck.json')]) expect(readFileSync(path, 'utf8')).toBe(old);
});

it('따라잡기나 매체 추가가 시작됐거나 관리 폴더가 다른 장치에 있으면 쓰지 않는다', async () => {
	const { site, file, gitDir } = await checkout();
	const write = () => replaceDeckFile(site, 'book', bytes(old), bytes(next));
	for (const [name, message] of [['hub-catchup.json', '따라잡기'], ['hub-media-add.json', 'hub media add']]) {
		hooks.now.chmod = () => writeFileSync(join(gitDir, name), '{}');
		expect(write).toThrow(message);
		hooks.now = {};
		expect(write).toThrow(message);
		unlinkSync(join(gitDir, name));
	}
	hooks.now.device = gitDir;
	expect(write).toThrow('장치');
	expect(readFileSync(file, 'utf8')).toBe(old);
});

it('읽어 둔 소유 등록이 달라졌거나 없거나 링크이면 덱도 폴더도 놓지 않는다', async () => {
	const { site, root, file, registry, pending } = await checkout();
	const write = () => replaceDeckFile(site, 'book', bytes(old), bytes(next));
	const place = () => placeDeckFolder(site, 'talk', files);
	for (const change of [
		() => writeFileSync(registry, 'hub'),
		() => rmSync(registry, { force: true }),
		() => {
			rmSync(registry, { force: true });
			symlinkSync(file, registry);
		}
	]) {
		for (const run of [write, place]) {
			// 쓰기 시작한 뒤에 바뀌어도 이름을 바꾸기 전에 본다.
			hooks.now.chmod = change;
			expect(run).toThrow('파일 편집 권한이 없습니다. hub try로 실험을 먼저 이어받으세요.');
			hooks.now = {};
			expect(run).toThrow('파일 편집 권한이 없습니다.');
			rmSync(registry, { force: true });
			writeFileSync(registry, 'files');
		}
	}
	expect(readFileSync(file, 'utf8')).toBe(old);
	expect([existsSync(join(root, 'decks/talk')), pending()]).toEqual([false, []]);
});

const files = [
	{ path: 'decks/talk/deck.json', bytes: bytes(next), mode: '100644' as const },
	{ path: 'decks/talk/notes/run.sh', bytes: bytes('#!/bin/sh\n'), mode: '100755' as const }
];

it('되살리는 폴더는 다 쓴 뒤에 한꺼번에 나타나고, 끊기면 덱도 임시 폴더도 남지 않는다', async () => {
	const { site, root, visible, pending } = await checkout();
	const folder = join(root, 'decks/talk');
	const seen: unknown[] = [];
	hooks.now.rename = () => {
		seen.push(existsSync(folder), visible());
		throw new Error('끊김');
	};
	expect(() => placeDeckFolder(site, 'talk', files)).toThrow('끊김');
	expect(seen).toEqual([false, '']);
	expect([existsSync(folder), visible(), pending()]).toEqual([false, '', []]);
	hooks.now = {};
	placeDeckFolder(site, 'talk', files);
	expect(readFileSync(join(folder, 'deck.json'), 'utf8')).toBe(next);
	expect([lstatSync(join(folder, 'deck.json')).mode & 0o777, lstatSync(join(folder, 'notes/run.sh')).mode & 0o777]).toEqual([0o644, 0o755]);
	expect(pending()).toEqual([]);
});

it('비어 있는 폴더라도 이미 있으면 되살리지 않는다', async () => {
	const { site, root, pending } = await checkout();
	const folder = join(root, 'decks/talk');
	mkdirSync(folder);
	expect(() => placeDeckFolder(site, 'talk', files)).toThrow('이미');
	expect(readdirSync(folder)).toEqual([]);
	expect(pending()).toEqual([]);
});
