/** 빌드한 서버와 CLI가 실제 Git과 매체 폴더를 통해 공유·동기화하는지 본다. */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { builderBarrier } from '../helpers/builder-barrier.ts';
import { commandCheckout, HUB_COMMAND_VERSION } from '../../src/slices/content-landing/index.server.ts';
import { HUB } from '../helpers/build.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { run } from '../helpers/hub-commands.ts';
import { syncRepos } from '../helpers/sync-repos.ts';

/** 쓰기 명령은 실제 명령줄에서 서버의 판과 응답을 검사한다. */
async function cli(hub: Hub, cwd: string, ...args: string[]) {
	const result = await run(process.execPath, [join(HUB, 'build/hub.js'), '--server', hub.url, ...args], cwd);
	expect(result.code, result.output + hub.output()).toBe(0);
	return result.output;
}

/** 전송 프로토콜 도중 프로세스를 재시작하는 시험에서만 명령을 한 단계씩 보낸다. */
async function command(hub: Hub, body: object, path = 'transfer') {
	return fetch(hub.url + '/api/hub/' + path, {
		method: 'POST', headers: { origin: hub.url, 'content-type': 'application/json', 'x-hub-command-version': HUB_COMMAND_VERSION },
		body: JSON.stringify(body)
	});
}

/** 한 쌍의 기기가 전용 폴더에만 쓰고 각자의 허브에서 같은 원격을 선택한다. */
async function pair() {
	const repos = await syncRepos();
	const start = async (content: string, env: Record<string, string> = {}, nodeArgs?: string[]) => {
		const hub = await startHub({ content, nodeArgs, env: {
			HUB_SYNC_REMOTE: 'origin', HUB_MEDIA_STORE: repos.store, HUB_AUTOSAVE_MS: '120000',
			HUB_SYNC_INTERVAL_MS: '120000', HUB_SYNC_QUIET_MS: '120000', pnpm_config_offline: 'true', ...env
		} });
		repos.close.push(hub.close);
		return hub;
	};
	return { ...repos, start };
}

it('여러 매체를 한 번에 저장하고 공유한 실험만 다른 기기에 표시한 뒤 최초 열기에서 바이트를 받는다', async () => {
	const { first, second, dir, start, bare, base, store } = await pair();
	const sender = await start(first);
	const name = 'travel';
	await cli(sender, dir, 'try', name);
	const root = join(first + '.workspaces', name);
	const before = await commandCheckout(root, process.env);
	const bytes = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="31" height="43"><circle r="10"/></svg>');
	const hash = createHash('sha256').update(bytes).digest('hex');
	const object = join('objects', hash.slice(0, 2), hash);
	const input = join(dir, 'circle.svg');
	const other = join(dir, 'circle-again.svg');
	await writeFile(input, bytes);
	await writeFile(other, bytes);
	await cli(sender, root, 'media', 'add', input, other);
	const saved = await commandCheckout(root, process.env);
	expect(saved?.checkout.commit).not.toBe(before?.checkout.commit);
	await writeFile(join(root, 'article.txt'), '나중 편집');
	await cli(sender, root, 'share');
	const tip = (await bare('rev-parse', name)).trim();
	expect((await bare('rev-parse', tip + '^')).trim()).toBe(saved?.checkout.commit);
	expect((await bare('rev-parse', tip + '^^')).trim()).toBe(before?.checkout.commit);
	expect((await bare('rev-parse', 'main')).trim()).toBe(base);
	expect(await bare('show', tip + ':article.txt')).toBe('나중 편집');
	expect(await readFile(join(store, object))).toEqual(bytes);
	const receiver = await start(second);
	await cli(receiver, dir, 'sync');
	expect(JSON.parse(await cli(receiver, dir, 'shared'))).toEqual({ experiments: [{ name, commit: tip }] });
	const opened = join(second + '.workspaces', name);
	const destination = join(second, '.git/hub/media', object);
	expect(existsSync(opened)).toBe(false);
	expect(existsSync(destination)).toBe(false);
	await cli(receiver, dir, 'try', name);
	expect((await commandCheckout(opened, process.env))?.checkout.commit).toBe(tip);
	expect(await readFile(destination)).toEqual(bytes);
	expect(await readFile(join(opened, 'article.txt'), 'utf8')).toBe('나중 편집');
	expect(await (await fetch(receiver.url + '/api/hub/sync')).json()).toMatchObject({
		sync: { report: { state: 'synced', experiment: null }, running: false }, writeBlocked: false
	});

	// 다시 공유한 것은 이미 연 사본에 오지 않는다. 그 사본을 버리고 열면 받는다(docs/guide/offline.md)
	await writeFile(join(root, 'article.txt'), '다시 공유한 편집');
	await cli(sender, root, 'share');
	const next = (await bare('rev-parse', name)).trim();
	await cli(receiver, dir, 'sync');
	expect(JSON.parse(await cli(receiver, dir, 'shared'))).toEqual({ experiments: [{ name, commit: next }] });
	await cli(receiver, dir, 'try', name);
	expect((await commandCheckout(opened, process.env))?.checkout.commit).toBe(tip);
	const [, token = ''] = /--confirm (\S+)/.exec(await cli(receiver, dir, 'drop', name, '--preview')) ?? [];
	await cli(receiver, dir, 'drop', name, '--confirm', token);
	await cli(receiver, dir, 'try', name);
	expect((await commandCheckout(opened, process.env))?.checkout.commit).toBe(next);
	expect(await readFile(join(opened, 'article.txt'), 'utf8')).toBe('다시 공유한 편집');
});

it('진행 중인 매체 명령은 재시작해도 저장·인수·따라잡기·반영·공유를 막고 취소 뒤에만 편집을 재개한다', async () => {
	const { start, first, dir, bare } = await pair();
	const name = 'pending';
	const server = await start(first);
	await cli(server, dir, 'try', name);
	const root = join(first + '.workspaces', name);
	const here = await commandCheckout(root, process.env);
	if (!here) throw new Error('작업 사본을 만들지 못했습니다.');
	const cursor = { branch: name, checkout: here.checkout };
	const token = 'ab'.repeat(16);
	expect(await (await command(server, { action: 'media-begin', ...cursor, token })).json()).toEqual({ state: 'media-ready' });
	await server.close();
	await writeFile(join(root, 'article.txt'), '중간 상태');
	const resumed = await start(first, { HUB_AUTOSAVE_MS: '5' });
	for (const action of ['save', 'catchup', 'check']) {
		expect((await command(resumed, { action, ...cursor }, 'experiment')).status).toBe(409);
	}
	expect((await command(resumed, { action: 'try', name }, 'experiment')).status).toBe(409);
	expect((await command(resumed, cursor, 'land')).status).toBe(409);
	expect((await command(resumed, { action: 'share', ...cursor })).status).toBe(409);
	expect(await (await command(resumed, { action: 'status', ...cursor }, 'experiment')).json())
		.toMatchObject({ state: 'ready', mediaPending: true });
	expect(await cli(resumed, root, 'status')).toContain('hub media add');
	const created = join(root, 'decks/forum');
	const refused = await run(process.execPath, [join(HUB, 'build/hub.js'), '--server', resumed.url, 'deck', 'new', 'forum'], root);
	expect(refused.code).toBe(1);
	expect(refused.output).toContain('hub media add');
	expect(existsSync(created)).toBe(false);
	expect((await commandCheckout(root, process.env))?.checkout).toEqual(cursor.checkout);
	expect(await bare('branch', '--list', name)).toBe('');
	expect((await command(resumed, { action: 'media-cancel', ...cursor, token })).status).toBe(200);
	await expect.poll(async () => {
		const current = await commandCheckout(root, process.env);
		return !!current && current.checkout.commit !== cursor.checkout.commit;
	}, { timeout: 10_000 }).toBe(true);
	expect(await cli(resumed, root, 'status')).not.toContain('hub media add');
	await cli(resumed, root, 'deck', 'new', 'forum');
	expect(existsSync(join(created, 'deck.json'))).toBe(true);
});

it('실제 서버가 반영 후 조용한 시간에 보내고 다른 기기는 주기적으로 받아 같은 내용을 게시한다', async () => {
	const { first, second, a, b, bare, dir, start, base } = await pair();
	const sender = await start(first, { HUB_SYNC_QUIET_MS: '30' });
	await cli(sender, dir, 'try', 'local');
	const trial = first + '.workspaces/local';
	await writeFile(join(trial, 'article.txt'), '반영한 원문');
	await cli(sender, trial, 'land');
	const live = (await a('rev-parse', 'main')).trim();
	expect(live).not.toBe(base);
	await expect.poll(async () => (await bare('rev-parse', 'main')).trim(), { timeout: 60_000 }).toBe(live);
	expect(await bare('branch', '--list', 'local')).toBe('');
	const receiver = await start(second, { HUB_SYNC_INTERVAL_MS: '300' });
	const status = async () => (await fetch(receiver.url + '/api/hub/sync')).json();
	await expect.poll(status, { timeout: 60_000 }).toMatchObject({ sync: { report: { state: 'synced' } } });
	expect((await b('rev-parse', 'main')).trim()).toBe(live);
	expect(await readFile(join(second, 'article.txt'), 'utf8')).toBe('반영한 원문');
	const manual = await fetch(receiver.url + '/api/hub/sync', {
		method: 'POST', headers: { origin: receiver.url, 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' }
	});
	expect(manual.status, await manual.clone().text()).toBe(200);
	expect(await manual.json()).toMatchObject({ sync: { report: { state: 'synced' } } });
});

it('원격 후보 검사 중 강제 종료하면 라이브를 보존하고 다시 켠 뒤 한 번만 반영한다', async () => {
	const { first, second, a, b, start, close, base } = await pair();
	const barrier = await builderBarrier();
	close.push(barrier.cleanup);
	const hub = await start(first, { PH_TEST_BUILDER: barrier.builderJs }, ['--import', join(HUB, 'tests/helpers/swap-builder.ts')]);
	close.push(barrier.open);
	await fetch(hub.url + '/decks.json');
	await writeFile(join(second, 'article.txt'), '받을 변경');
	await b('commit', '-qam', '받을 변경');
	await b('push', '-q', 'origin', 'main');
	const head = (await b('rev-parse', 'HEAD')).trim();
	const builds = await barrier.starts();
	await barrier.hold();
	const pending = command(hub, { action: 'sync' }).catch(() => null);
	await barrier.started(builds + 1);
	process.kill(hub.pid, 'SIGKILL');
	expect(await pending).toBeNull();
	await barrier.open();
	expect((await a('rev-parse', 'HEAD')).trim()).toBe(base);
	expect(await a('status', '--porcelain')).toBe('');
	const next = await start(first);
	for (let i = 0; i < 2; i++) {
		expect(await (await command(next, { action: 'sync' })).json(), next.output()).toMatchObject({ report: { state: 'synced', head } });
	}
	expect((await a('rev-parse', 'HEAD^')).trim()).toBe(base);
	expect(await readFile(join(first, 'article.txt'), 'utf8')).toBe('받을 변경');
	expect(await a('status', '--porcelain')).toBe('');
}, 120_000);
