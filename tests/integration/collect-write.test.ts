/** 운영 체크아웃·매체·원격을 쓰지 않고 실제 서버, CLI, Git과 기기 매체 폴더를 함께 연다. */
import { existsSync, statSync } from 'node:fs';
import { copyFile, link, mkdir, readFile, readdir, rename, symlink, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { expect, it, onTestFinished, vi } from 'vitest';
import {
	collectReferences, commandCheckout, HUB_COLLECT_PATH, HUB_COMMAND_VERSION, HUB_COMMAND_VERSION_HEADER,
	resumeCollection, type CollectPlan
} from '../../src/slices/content-landing/index.server.ts';
import { ENCODING, prepareReferenceMedia } from '../../src/slices/media/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { HUB, quietLog, tempDir } from '../helpers/build.ts';
import { cleanAll } from '../helpers/clean-all.ts';
import { gitIn } from '../helpers/content-repo.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { run } from '../helpers/hub-commands.ts';

// 수집 명령을 보내고 받는 사이에 끼어든다. 그 밖의 요청은 실제 서버로 그대로 간다
type Sent = Record<string, unknown>;
const wire = vi.hoisted((): { before(command: Sent): Promise<void>; after(command: Sent, response: Response): Promise<void> } => ({
	before: async () => {},
	after: async () => {}
}));
vi.mock(import('../../src/slices/content-landing/command-post.server.ts'), async (original) => {
	const actual = await original();
	return {
		...actual,
		post: async (server, path, command, options) => {
			const sent = path === HUB_COLLECT_PATH ? { ...command } : {};
			await wire.before(sent);
			const response = await actual.post(server, path, command, options);
			await wire.after(sent, response);
			return response;
		}
	};
});

const name = 'reference';
const path = 'library/items/site-day.json';
const collected = { at: '2026-12-22T00:00:00Z', how: '직접 제작' };
const site = {
	v: 1, kind: 'site', id: 'site-day', title: '낮', collected, tags: [], rights: { note: '직접 제작' },
	media: [], marks: { like: true, note: '판정 원문' }, favorite: true
};
const single = (title: string, replace = false) => ({ files: [{ path, text: JSON.stringify({ ...site, title }), replace }] });

async function cli(hub: Hub, cwd: string, ...args: string[]) {
	const result = await run(process.execPath, [join(HUB, 'build/hub.js'), '--server', hub.url, ...args], cwd);
	expect(result.code, result.output + hub.output()).toBe(0);
	return result.output;
}

async function fixture(delay = 120_000) {
	const { dir, cleanup } = await tempDir('ph-collect-write-');
	const close: (() => Promise<void>)[] = [];
	onTestFinished(async () => {
		try { await cleanAll([...close.reverse(), cleanup]); }
		finally { vi.unstubAllEnvs(); }
	});
	vi.stubEnv('HOME', dir);
	vi.stubEnv('XDG_CONFIG_HOME', dir);
	const live = join(dir, 'live');
	await mkdir(live);
	const git = gitIn(live);
	await git('init', '-b', 'main');
	for (const file of ['package.json', 'pnpm-lock.yaml']) await copyFile(join(HUB, 'examples/content', file), join(live, file));
	await writeFile(join(live, '.gitignore'), 'node_modules/\n.hub/\n.agents/skills/presentation-hub-*\n.claude/skills/presentation-hub-*\n');
	await git('add', '-A');
	await git('commit', '-qm', '첫 내용');
	const open = async (share = false) => {
		const hub = await startHub({ content: live, env: {
			HUB_AUTOSAVE_MS: String(delay), pnpm_config_offline: 'true',
			// 공유 포트만 켠다. 합성 저장소에는 원격이 없으며 전송 전에 거절해야 한다.
			HUB_SYNC_REMOTE: share ? 'synthetic' : '', HUB_SYNC_INTERVAL_MS: '120000', HUB_SYNC_QUIET_MS: '120000'
		} });
		close.push(hub.close);
		return hub;
	};
	const hub = await open();
	await cli(hub, dir, 'try', name);
	const root = join(live + '.workspaces', name);
	const here = await commandCheckout(root, process.env);
	if (!here) throw new Error('작업 사본을 열지 못했습니다.');
	const { checkout, gitDir } = here;
	const options = { cwd: root, env: process.env, server: hub.url };
	const head = async () => (await git('rev-parse', name)).trim();
	return { dir, live, root, options, hub, git, head, checkout, gitDir, open };
}

async function post(hub: Hub, body: object | string, headers: Record<string, string> = {}, api = HUB_COLLECT_PATH) {
	return fetch(hub.url + api, {
		method: 'POST', headers: { origin: hub.url, 'content-type': 'application/json', [HUB_COMMAND_VERSION_HEADER]: HUB_COMMAND_VERSION, ...headers },
		body: typeof body === 'string' ? body : JSON.stringify(body)
	});
}

it('기기 매체와 파생 관계, 두 항목과 캔버스, 묶음을 한 번에 저장하고 검사한 커밋만 반영한다', async () => {
	const { root, live, options, hub, git, checkout, gitDir } = await fixture(5);
	const image = await sharp({ create: { width: 20, height: 30, channels: 3, background: 'red' } }).png().toBuffer();
	const media = await prepareReferenceMedia({
		contentDir: root, hubRoot: HUB, inputs: [{ name: 'cover.png', bytes: image }], encoding: ENCODING
	}, { readCheckout, report: quietLog });
	const refs = media.added.map(({ ref }) => ref);
	const folder = 'library/taste/day';
	const taste = { ...site, id: 'taste-day', kind: 'taste', from: site.id, media: refs, detail: { folder, pieces: ['cover'] } };
	const set = { v: 1, id: 'day', name: '낮', about: [], created: collected, members: [{ item: taste.id, piece: 'cover' }] };
	const files = [
		{ path, text: JSON.stringify({ ...site, media: refs, detail: { captures: refs } }) },
		{ path: 'library/items/taste-day.json', text: JSON.stringify(taste) },
		{ path: 'library/sets/day.json', text: JSON.stringify(set) },
		{ path: folder + '/index.html', text:
			'<template id="cover"><img src="/media/' + refs[0].slice(6) + '" alt="낮"></template><script src="canvas.js"></script>' },
		{ path: folder + '/canvas.js', text: 'document.title = "낮";' }
	];
	const { commit } = await collectReferences(options, async (input) => {
		expect(input).toEqual({ root, files: [], commit: checkout.commit });
		return { files, media };
	});
	expect((await git('rev-parse', name + '^')).trim()).toBe(checkout.commit);
	expect((await git('rev-parse', name)).trim()).toBe(commit);
	expect(media.files.some(({ path }) => path.startsWith('media/derived/'))).toBe(true);
	for (const file of [...files, ...media.files]) expect(await git('show', commit + ':' + file.path)).toBe(file.text);
	expect((await readdir(gitDir)).filter((f) => f.startsWith('hub-collect'))).toEqual([]);
	expect(await gitIn(root)('status', '--porcelain')).toBe('');
	expect(existsSync(join(live, path))).toBe(false);
	// 기존 첨부물만 재사용하는 재수집은 빈 커밋을 만들지 않는다.
	const same = await collectReferences(options, async () => ({ files: files.map((file) => ({ ...file, replace: true })) }));
	expect(same.commit).toBe(commit);
	expect(await cli(hub, root, 'check')).toContain(commit);
	await cli(hub, root, 'land');
	expect(await readFile(join(live, path), 'utf8')).toBe(files[0].text);
});

/** 실제 서버가 승인한 뒤 CLI에 돌아가는 응답만 끊는다. 작업 사본은 여전히 승인 직전 그대로다. */
async function interrupt(options: Parameters<typeof collectReferences>[0], plan: CollectPlan) {
	let token: unknown = '';
	const { after } = wire;
	wire.after = async (command, response) => {
		if (command.action !== 'seal' || !response.ok) return;
		token = command.token;
		await response.body?.cancel();
		throw new Error('응답 유실');
	};
	try {
		await expect(collectReferences(options, async () => plan)).rejects.toThrow(/resume/);
		expect(token).toMatch(/^[a-f0-9]{32}$/);
		return String(token);
	} finally {
		wire.after = after;
	}
}

it('중단된 가져오기와 캔버스 각각에 맞는 재개 명령을 보여 주고 승인한 판을 한 번만 저장한다', async () => {
	const { hub, root, options, head, git } = await fixture();
	const set = { v: 1, id: 'day', name: '낮', about: [], created: collected, members: [{ item: site.id }] };
	const folder = 'library/taste/day';
	const taste = { ...site, id: 'taste-day', kind: 'taste', from: site.id, detail: { folder, pieces: ['cover'] } };
	const plans = {
		import: { files: [...single('낮').files, { path: 'library/sets/day.json', text: JSON.stringify(set) }] },
		canvas: { files: [
			{ path: 'library/items/taste-day.json', text: JSON.stringify(taste) },
			{ path: folder + '/index.html', text: '<template id="cover">낮</template><script src="canvas.js"></script>' },
			{ path: folder + '/canvas.js', text: 'document.title = "낮";' }
		] }
	};
	for (const [action, plan] of Object.entries(plans)) {
		const before = await head();
		await interrupt(options, plan);
		expect(await cli(hub, root, 'status')).toContain('ref:' + action + ' --resume --server ' + hub.url);
		const result = await run(process.execPath, [join(HUB, 'build/ref.js'), action, '--resume', '--server', hub.url], root);
		expect(result.code, result.output).toBe(0);
		const after = await head();
		expect(result.output).toContain('HEAD ' + after);
		expect((await git('rev-parse', after + '^')).trim()).toBe(before);
		for (const file of plan.files) expect(await git('show', after + ':' + file.path)).toBe(file.text);
	}
});

it('출처, 명령 판, 입력 크기, 중복 키, 소유권, 잘못된 계획과 무단 교체를 거절한다', async () => {
	const { hub, dir, root, options, checkout, gitDir, head } = await fixture();
	const command = { action: 'snapshot', branch: name, checkout, token: 'a'.repeat(32) };
	expect((await post(hub, command, { 'sec-fetch-site': 'same-origin' })).status).toBe(403);
	expect((await post(hub, command, { [HUB_COMMAND_VERSION_HEADER]: '0' })).status).toBe(409);
	expect((await post(hub, JSON.stringify(command) + ' '.repeat(8192))).status).toBe(413);
	expect((await post(hub, '{"action":"seal",' + JSON.stringify(command).slice(1))).status).toBe(400);
	expect((await post(hub, { ...command, path })).status).toBe(400);
	expect((await post(hub, { ...command, checkout: { ...checkout, repository: '0'.repeat(64) } })).status).toBe(409);
	expect((await post(hub, { ...command, checkout: { ...checkout, commit: '1'.repeat(40) } })).status).toBe(409);
	await expect(collectReferences(options, async () => single('처음', true))).rejects.toThrow();
	const file = single('낮').files[0];
	for (const bad of ['../outside', 'library/items/../bad.json', 'library/reasons.json', 'library/taste/day/index.html']) {
		await expect(collectReferences(options, async () => ({ files: [file, { path: bad, text: 'x' }] }))).rejects.toThrow();
	}
	await expect(collectReferences(options, async () => ({ files: [file, file] }))).rejects.toThrow();
	await expect(collectReferences(options, async () => ({ files: [{ path, text: '{}' }] }))).rejects.toThrow();
	expect(await head()).toBe(checkout.commit);
	const { commit } = await collectReferences(options, async () => single('낮'));
	await expect(collectReferences(options, async () => single('밤'))).rejects.toThrow();
	await expect(collectReferences(options, async () => ({ files: [
		{ path, text: JSON.stringify({ ...site, favorite: false }), replace: true }
	] }))).rejects.toThrow();
	expect(await head()).toBe(commit);
	expect(await readFile(join(root, path), 'utf8')).toBe(file.text);
	expect((await readdir(gitDir)).filter((f) => f.startsWith('hub-collect'))).toEqual([]);
	await rename(join(root, 'library'), join(dir, 'outside'));
	await symlink(join(dir, 'outside'), join(root, 'library'));
	await expect(collectReferences(options, async () => single('밤', true))).rejects.toThrow();
	expect(await readFile(join(dir, 'outside/items/site-day.json'), 'utf8')).toBe(file.text);
});

it('고정해서 읽은 대상이 같은 내용의 다른 파일이 되거나 HEAD가 옮겨지면 저장하지 않는다', async () => {
	const { root, hub, options, head, gitDir } = await fixture();
	const first = await collectReferences(options, async () => single('낮'));
	const target = join(root, path);
	const text = await readFile(target, 'utf8');
	await expect(collectReferences(options, async ({ files }) => {
		expect(Buffer.from(files[0].bytes).toString()).toBe(text);
		await rename(target, join(gitDir, 'old'));
		await writeFile(target, text);
		return single('밤', true);
	})).rejects.toThrow(/달라/);
	expect(await head()).toBe(first.commit);
	await expect(collectReferences(options, async () => {
		await writeFile(join(root, 'new.txt'), '별도 편집');
		await cli(hub, root, 'save');
		return single('밤', true);
	})).rejects.toThrow();
	expect(await head()).not.toBe(first.commit);
	expect(await readFile(target, 'utf8')).toBe(text);
	expect(await readFile(join(root, 'new.txt'), 'utf8')).toBe('별도 편집');
});

it('승인만 된 깨끗한 실험을 재시작해도 이전 커밋의 반영·공유, 인수와 앞서 확인한 보관 요청을 막는다', async () => {
	const { hub, git, root, head, open, options, checkout, gitDir } = await fixture();
	const live = await git('rev-parse', 'main');
	const first = await collectReferences(options, async () => single('낮'));
	const base = { branch: name, checkout: { ...checkout, commit: first.commit } };
	const target = { name, checkout: null };
	const preview = await post(hub, { ...target, action: 'preview' }, {}, '/api/hub/drop');
	expect(preview.status).toBe(200);
	const { token } = (await preview.json()).preview;
	await interrupt(options, single('밤', true));
	const journal = join(gitDir, 'hub-collect.json');
	const raw = await readFile(journal);
	await hub.close();
	const again = await open(true);
	expect(await git('remote')).toBe('');
	const notice = await cli(again, root, 'status');
	expect(notice).toContain('ref:site --resume --server ' + again.url);
	expect(notice).not.toContain('저장됨');
	const attempts = await Promise.all([
		post(again, base, {}, '/api/hub/land'),
		post(again, { branch: name }, {}, '/api/hub/land'),
		post(again, { ...base, action: 'share' }, {}, '/api/hub/transfer'),
		post(again, { action: 'try', name }, {}, '/api/hub/experiment'),
		post(again, { ...target, action: 'drop', token, remote: null }, {}, '/api/hub/drop')
	]);
	for (const response of attempts) {
		expect(response.status).toBe(409);
		expect(await response.json()).toMatchObject({ state: 'rejected', message: expect.stringContaining('수집') });
	}
	const deck = await run(process.execPath, [join(HUB, 'build/hub.js'), '--server', again.url, 'deck', 'new', 'moon'], root);
	expect(deck.code).toBe(1);
	expect(deck.output).toContain('수집');
	expect(await gitIn(root)('status', '--porcelain')).toBe('');
	expect(await head()).toBe(first.commit);
	expect(await git('rev-parse', 'main')).toBe(live);
	expect(await readFile(journal)).toEqual(raw);
	expect(await readFile(join(root, path), 'utf8')).toBe(single('낮').files[0].text);
	const moved = journal + '.saved';
	await rename(journal, moved);
	await symlink(moved, journal);
	const broken = await cli(again, root, 'status');
	expect(broken).toContain('수집 기록을 확인할 수 없습니다');
	expect(broken).not.toMatch(/저장됨|--resume/);
	expect((await post(again, base, {}, '/api/hub/land')).status).toBe(409);
	expect(await readFile(moved)).toEqual(raw);
	await unlink(journal);
	await rename(moved, journal);
	expect((await resumeCollection({ ...options, server: again.url })).commit).not.toBe(first.commit);
});

it('기존 항목을 옮기고 새 파일을 연결하다 끊겨도 인수·보관·다른 저장을 막고 재시작 뒤 한 번만 커밋한다', async () => {
	const { hub, root, options, gitDir, open, head, git } = await fixture(5);
	const first = await collectReferences(options, async () => single('낮'));
	const next = single('밤', true).files[0];
	const extra = { path: 'library/items/site-second.json', text: JSON.stringify({ ...site, id: 'site-second' }) };
	const token = await interrupt(options, { files: [next, extra] });
	const prefix = join(gitDir, 'hub-collect-' + token);
	await rename(join(root, path), prefix + '-0-old');
	await link(prefix + '-1', join(root, extra.path));
	await hub.close();
	const again = await open();
	const notice = await cli(again, root, 'status');
	expect(notice).toContain('저장하지 않은 변경 있음');
	expect(notice).toContain('ref:site --resume');
	const here = await commandCheckout(root, process.env);
	const base = { branch: name, checkout: here?.checkout };
	expect((await post(again, { ...base, action: 'finish', token: '0'.repeat(32) })).status).toBe(409);
	expect((await post(again, { ...base, action: 'media-begin', token }, {}, '/api/hub/transfer')).status).toBe(409);
	expect((await post(again, { action: 'preview', name, checkout: null }, {}, '/api/hub/drop')).status).toBe(409);
	expect((await post(again, { action: 'try', name }, {}, '/api/hub/experiment')).status).toBe(409);
	expect((await post(again, { ...base, action: 'save' }, {}, '/api/hub/experiment')).status).toBe(409);
	expect((await post(again, base, {}, '/api/hub/land')).status).toBe(409);
	expect((await fetch(again.url + '/api/w/' + name + '/library')).status).toBe(503);
	expect(await head()).toBe(first.commit);
	const retry = { ...options, server: again.url };
	const result = await resumeCollection(retry);
	expect((await git('rev-parse', name + '^')).trim()).toBe(first.commit);
	expect(await head()).toBe(result.commit);
	expect(await readFile(join(root, path), 'utf8')).toBe(next.text);
	expect(await gitIn(root)('status', '--porcelain')).toBe('');
	expect((await readdir(gitDir)).filter((f) => f.startsWith('hub-collect'))).toEqual([]);
	await expect(resumeCollection(retry)).rejects.toThrow(/기록/);
});

it('읽기 전용으로 재시작해도 일부만 설치된 수집의 목록·원문·캔버스를 열거나 기록을 바꾸지 않는다', async () => {
	const { root, live, hub, git, head, gitDir, options, open } = await fixture();
	const first = await collectReferences(options, async () => single('낮'));
	const next = single('밤', true).files[0];
	const extra = { path: 'library/items/site-second.json', text: JSON.stringify({ ...site, id: 'site-second' }) };
	const token = await interrupt(options, { files: [next, extra] });
	const staged = join(gitDir, 'hub-collect-' + token);
	await rename(join(root, path), staged + '-0-old');
	await rename(staged + '-0', join(root, path));
	const prefix = '/api/w/' + name + '/library';
	expect((await fetch(hub.url + prefix)).status).toBe(503);
	await hub.close();

	const hook = join(live, '.git/hooks/pre-commit');
	await rename(hook, hook + '.old');
	await git('config', '--local', 'core.hooksPath', 'custom-hooks');
	const records = [
		join(gitDir, 'hub-collect.json'), join(gitDir, 'presentation-hub-writer'),
		join(live, '.git/presentation-hub-experiments', name), join(gitDir, 'index'), staged + '-0-old', staged + '-1'
	];
	const before = await Promise.all(records.map((file) => readFile(file)));
	const viewer = await open();
	for (const suffix of ['', '/items/site-day', '/items/site-second', '/reasons', '/taste/day/index.html', '/taste/day/canvas.js']) {
		const response = await fetch(viewer.url + prefix + suffix);
		expect(response.status, suffix).toBe(503);
		expect(response.headers.has('etag')).toBe(false);
		expect(await response.text()).not.toMatch(/낮|밤|site-day|site-second/);
	}
	expect((await fetch(viewer.url + prefix + '/items/site-day', { method: 'HEAD' })).status).toBe(503);
	expect((await fetch(viewer.url + '/api/library')).status).toBe(200);
	await git('config', '--local', '--unset', 'core.hooksPath');
	expect((await fetch(viewer.url + prefix)).status).toBe(503);
	expect(await head()).toBe(first.commit);
	expect(await readFile(join(root, path), 'utf8')).toBe(next.text);
	expect(existsSync(join(root, extra.path))).toBe(false);
	expect(await Promise.all(records.map((file) => readFile(file)))).toEqual(before);
	expect(existsSync(hook)).toBe(false);
	expect(existsSync(join(live, 'custom-hooks'))).toBe(false);
	await viewer.close();

	await rename(hook + '.old', hook);
	const again = await open();
	expect((await fetch(again.url + prefix)).status).toBe(503);
	const result = await resumeCollection({ ...options, server: again.url });
	expect(await head()).toBe(result.commit);
	expect((await git('rev-parse', name + '^')).trim()).toBe(first.commit);
	expect(await (await fetch(again.url + prefix)).json()).toMatchObject({
		items: [{ id: 'site-day', title: '밤' }, { id: 'site-second' }], writable: false
	});
});

it('설치 후 저장 전에 인덱스가 잠기면 기존 항목과 인덱스를 보존한다', async () => {
	const { options, root, gitDir, head } = await fixture();
	const first = await collectReferences(options, async () => single('낮'));
	const lock = join(gitDir, 'index.lock');
	const { before } = wire;
	onTestFinished(() => { wire.before = before; });
	wire.before = async ({ action }) => { if (action === 'finish') await writeFile(lock, ''); };
	await expect(collectReferences(options, async () => single('밤', true))).rejects.toThrow();
	expect(existsSync(lock)).toBe(true);
	await unlink(lock);
	expect(await head()).toBe(first.commit);
	expect(await readFile(join(root, path), 'utf8')).toBe(single('낮').files[0].text);
	expect(await gitIn(root)('status', '--porcelain')).toBe('');
	expect((await readdir(gitDir)).filter((f) => f.startsWith('hub-collect'))).toEqual([]);
});

it.each(process.platform === 'darwin' ? ['현재', '재시동 전'] : ['현재'])(
	'%s 장치에서 커밋 이동 직후 중단되면 인덱스만 맞추고 작업 파일을 두 번 저장하지 않는다', async (boot) => {
		const { live, options, root, gitDir, head, open, hub, checkout, git } = await fixture();
		const hook = join(live, '.git/hooks/reference-transaction');
		await writeFile(hook, [
			'#!/bin/sh', 'test "$1" = committed || exit 0', 'dir=$(git rev-parse --absolute-git-dir) || exit 1',
			'test -f "$dir/hub-collect.json" && touch "$dir/index.lock"', ''
		].join('\n'), { mode: 0o700 });
		await expect(collectReferences(options, async () => single('낮'))).rejects.toThrow();
		const moved = await head();
		expect((await git('rev-parse', moved + '^')).trim()).toBe(checkout.commit);
		expect(existsSync(join(gitDir, 'hub-collect.json'))).toBe(true);
		await hub.close();
		if (boot === '재시동 전') {
			const journal = join(gitDir, 'hub-collect.json');
			const dev = statSync(gitDir, { bigint: true }).dev;
			await writeFile(journal, (await readFile(journal, 'utf8')).replaceAll(dev + ':', (dev + 1n) + ':'));
			await unlink(join(gitDir, 'hub-location.json'));
		}
		await unlink(hook);
		await unlink(join(gitDir, 'index.lock'));
		const again = await open();
		expect(await cli(again, root, 'status')).toContain('ref:site --resume');
		expect((await resumeCollection({ ...options, server: again.url })).commit).toBe(moved);
		expect(await gitIn(root)('status', '--porcelain')).toBe('');
		expect(await head()).toBe(moved);
		expect(existsSync(join(gitDir, 'hub-collect.json'))).toBe(false);
	}
);

it('수집 승인 뒤 다른 작업자가 둔 같은 내용의 파일도 채택하지 않고 재시작 후 사용자 변경을 남긴다', async () => {
	const { root, hub, options, gitDir, checkout, open, head } = await fixture(5);
	const plan = single('낮');
	await interrupt(options, plan);
	const target = join(root, path);
	await mkdir(join(root, 'library/items'), { recursive: true });
	await writeFile(target, plan.files[0].text);
	await hub.close();
	const again = await open();
	const retry = { ...options, server: again.url };
	await expect(resumeCollection(retry)).rejects.toThrow();
	expect(await head()).toBe(checkout.commit);
	expect(await readFile(target, 'utf8')).toBe(plan.files[0].text);
	await writeFile(target, '사람의 편집');
	await expect(resumeCollection(retry)).rejects.toThrow();
	expect(await readFile(target, 'utf8')).toBe('사람의 편집');
	expect(existsSync(join(gitDir, 'hub-collect.json'))).toBe(true);
	expect((await post(again, { action: 'try', name }, {}, '/api/hub/experiment')).status).toBe(409);
	expect(await head()).toBe(checkout.commit);
	// 별도 편집을 옮기면 원래 승인했던 새 항목을 그대로 이어 갈 수 있다.
	await rename(target, join(gitDir, 'user-edit'));
	const { commit } = await resumeCollection(retry);
	expect(await head()).toBe(commit);
	expect(await readFile(target, 'utf8')).toBe(plan.files[0].text);
	expect(await readFile(join(gitDir, 'user-edit'), 'utf8')).toBe('사람의 편집');
});

it('승인 뒤 원래 작업자의 등록이나 계획 원문이 바뀌면 설치하지 않는다', async () => {
	const { live, root, options, gitDir, head, checkout } = await fixture();
	const token = await interrupt(options, single('낮'));
	const registration = join(live, '.git/presentation-hub-experiments', name);
	const raw = await readFile(registration, 'utf8');
	await writeFile(registration, raw.replace('"owner":"files"', '"owner":"hub"'));
	await expect(resumeCollection(options)).rejects.toThrow();
	await writeFile(registration, raw);
	const proposal = join(gitDir, 'hub-collect-' + token);
	const plan = await readFile(proposal, 'utf8');
	await writeFile(proposal, JSON.stringify(single('다른 항목')));
	await expect(resumeCollection(options)).rejects.toThrow();
	expect(existsSync(join(root, path))).toBe(false);
	expect(await head()).toBe(checkout.commit);
	await writeFile(proposal, plan);
	expect((await resumeCollection(options)).commit).not.toBe(checkout.commit);
});
