/** 빌드한 허브가 저장의 답을 미리 만드는 동안 들어온 저장·반영과 종료. 빌더를 붙들어 겹치는 차례를 정한다. */
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it, vi } from 'vitest';
import { ensureInstalled } from '../../src/slices/stage-build/index.server.ts';
import { builderBarrier } from '../helpers/builder-barrier.ts';
import { gitIn } from '../helpers/content-repo.ts';
import { book, fixture, format, original, path } from './deck-save-fixture.ts';
import { post } from './theme-fixture.ts';

const loader = fileURLToPath(new URL('../helpers/swap-builder.ts', import.meta.url));

function alive(pid: number) {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

/** 둘 중 먼저 뜬 프로세스가 어느 쪽이든 시험이 고른 빌더만 풀어 준다. */
async function preparing(first: 'live' | 'check' | 'neither' = 'live') {
	const repo = await fixture();
	const barrier = await builderBarrier();
	repo.close.push(barrier.cleanup);
	await barrier.hold();
	if (first !== 'live') expect(await ensureInstalled(repo.root, repo.root, () => {}, true)).toBeNull();
	const hub = await repo.start(['--import', loader], { PH_TEST_BUILDER: barrier.builderJs, HUB_TEST_SKIP_PREPARE: '' });
	repo.close.push(barrier.open);
	const list = fetch(hub.url + '/decks.json');
	await barrier.started(2);
	const pid = (file: string) => readFile(join(dirname(barrier.builderJs), file), 'utf8').then((text) => text.trim().split('\n'));
	const isolated = (await pid('isolated'))[0];
	const check = (await pid('starts')).indexOf(isolated) + 1;
	if (first !== 'neither') await barrier.release(first === 'check' ? check : 3 - check);
	if (first === 'live') expect((await list).status, hub.output()).toBe(200);
	const copies = async () => (await readdir(tmpdir())).filter((name) => name.startsWith(`ph-write-${hub.pid}-`)).length;
	const save = (title: string, id = 'book', bytes = original) => fetch(hub.url + '/api/decks/' + id, {
		method: 'PUT', body: format({ ...book, id, title }),
		headers: {
			origin: hub.url, 'content-type': 'application/json', 'if-match': '"' + createHash('sha256').update(bytes).digest('hex') + '"'
		}
	});
	return { ...repo, hub, barrier, copies, save, list, builder: Number(isolated), live: 3 - check };
}

it('미리 만드는 중에 들어온 저장은 빌더를 더 띄우지 않고 그 답으로 끝난다', async () => {
	const { git, head, initial, hub, barrier, copies, save } = await preparing();
	expect(await copies()).toBe(1);
	const saved = save('겹친 저장');
	await vi.waitFor(async () => { expect(await copies()).toBe(2); }, { timeout: 30_000 });
	expect(await head()).toBe(initial);
	await barrier.open();
	expect((await saved).status, hub.output()).toBe(204);
	expect(await git('show', 'HEAD:' + path)).toContain('겹친 저장');
	expect(await git('status', '--porcelain')).toBe('');
	expect(await barrier.starts()).toBe(2);
}, 120_000);

it('미리 만드는 중에 다른 입력의 반영이 main을 옮겨도 둘 다 끝나고, 다음 저장은 옮긴 판에 쌓인다', async () => {
	const { dir, git, head, hub, barrier, copies, save } = await preparing();
	const draft = join(dir, 'draft');
	await git('worktree', 'add', '-qb', 'draft', draft);
	const branch = gitIn(draft);
	// 빌더가 읽는 폴더의 파일이라 미리 만드는 답을 쓸 수 없다.
	await mkdir(join(draft, 'scenes'));
	await writeFile(join(draft, 'scenes/notes.md'), '메모\n');
	await branch('add', 'scenes');
	await branch('commit', '-qm', '실험');
	const theirs = (await branch('rev-parse', 'HEAD')).trim();
	const landed = post(hub, 'land', { branch: 'draft' });
	await barrier.started(3);
	await barrier.release(3);
	expect((await landed).status, hub.output()).toBe(200);
	expect(await head()).toBe(theirs);
	expect(await copies()).toBe(1);
	await barrier.open();
	await vi.waitFor(async () => { expect(await copies()).toBe(0); }, { timeout: 30_000 });
	expect((await save('옮긴 뒤')).status, hub.output()).toBe(204);
	expect((await git('rev-parse', 'HEAD^')).trim()).toBe(theirs);
	expect(await git('show', 'HEAD:' + path)).toContain('옮긴 뒤');
	expect(await git('status', '--porcelain')).toBe('');
}, 120_000);

it('미리 만드는 중에 끄면 빌더를 끝내고 검사 사본을 치운 뒤 스스로 끝난다', async () => {
	const { head, initial, hub, copies, builder } = await preparing();
	expect(alive(builder)).toBe(true);
	process.kill(hub.pid, 'SIGTERM');
	await vi.waitFor(() => { expect(alive(hub.pid)).toBe(false); }, { timeout: 15_000 });
	expect(alive(builder)).toBe(false);
	expect(await copies()).toBe(0);
	expect(await head()).toBe(initial);
}, 120_000);

it('첫 라이브 빌드가 멈춰 있어도 같은 태그로 겹친 두 저장은 한 번만 커밋한다', async () => {
	const { git, head, initial, hub, barrier, save, list } = await preparing('check');
	try {
		const results = await Promise.all([save('첫 저장'), save('첫 저장')]);
		expect(results.map((response) => response.status).sort(), hub.output()).toEqual([204, 412]);
		expect(await head()).not.toBe(initial);
		expect((await git('rev-parse', 'HEAD^')).trim()).toBe(initial);
		expect(await git('show', 'HEAD:' + path)).toContain('첫 저장');
		expect(await git('status', '--porcelain')).toBe('');
		expect(await barrier.starts()).toBe(2);
	} finally {
		await barrier.open();
	}
	expect((await list).status).toBe(200);
}, 90_000);

it('첫 라이브 빌드 중 둘째 저장과 다른 덱의 저장도 같은 장면 목록을 쓴다', async () => {
	const { save, barrier, list, root, git } = await preparing('check');
	try {
		expect((await save('첫째')).status).toBe(204);
		const again = async (id: string) => save('둘째', id, await readFile(join(root, 'decks', id, 'deck.json'), 'utf8'));
		const both = Promise.all([again('book'), again('article')]);
		try {
			const replies = await Promise.race([both, new Promise<null>((resolve) => setTimeout(() => resolve(null), 12_000))]);
			expect(replies?.map((r) => r.status)).toEqual([204, 204]);
			expect(await barrier.starts()).toBe(2);
		} finally {
			await barrier.open();
			await both;
		}
		expect((await git('rev-list', '--count', 'HEAD')).trim()).toBe('4');
	} finally {
		await barrier.open();
		await list;
	}
}, 90_000);

it('첫 빌드 중 누른 발표는 라이브가 준비되면 저장용 빌드를 기다리지 않는다', async () => {
	const { hub, barrier, list, live, initial, head } = await preparing('neither');
	const present = fetch(hub.url + '/api/decks/book/present', {
		method: 'POST', body: format({ ...book, title: '아직 저장하지 않은 발표' }),
		headers: {
			origin: hub.url, 'content-type': 'application/json', 'if-match': '"' + createHash('sha256').update(original).digest('hex') + '"'
		}
	});
	try {
		await barrier.release(live);
		expect((await list).status, hub.output()).toBe(200);
		const response = await Promise.race([present, new Promise<null>((resolve) => setTimeout(() => resolve(null), 5000))]);
		expect(response?.status, hub.output()).toBe(201);
		expect(await head()).toBe(initial);
	} finally {
		await barrier.open();
		await present;
	}
}, 90_000);
