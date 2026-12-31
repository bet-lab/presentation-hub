/** 동기화의 권한, 중단, 재개를 실제 Git·폴더·쓰기 큐에서 검증한다. 실패 지점은 검사·게시 포트로 만든다. */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { cp, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import * as transaction from '../../src/slices/content-landing/transaction.server.ts';
import * as child from '../../src/platform/child-json.server.ts';
import { commandCheckout, readTransferCommandResponse } from '../../src/slices/content-landing/index.server.ts';
import { manualClock, origin, post, silentRemote, syncService as fixture, syncUrl } from '../helpers/sync-service.ts';

it('첫 설치의 임시 파일은 빌드가 끝난 뒤 다시 확인하고 실제 외부 수정은 그대로 막는다', async () => {
	const { open, first, head, advance } = await fixture();
	const staged = join(first, '_tmp_install');
	const remote = await advance('수신한 원문');
	const server = open({}, async () => { await unlink(staged); });
	await server.ready;
	await writeFile(staged, '설치 중');
	expect(await server.run()).toMatchObject({ state: 'synced', head: remote });
	await writeFile(staged, '같은 이름으로 다시 만든 외부 파일');
	expect((await server.transfer(post({ action: 'sync' }))).status).toBe(409);
	expect(await readFile(staged, 'utf8')).toBe('같은 이름으로 다시 만든 외부 파일');
	expect(await head()).toBe(remote);
});

it('로컬 명령의 판·출처·본문과 브라우저의 출처를 구분하고 기기 설정이 없으면 Git 원격이 있어도 보내지 않는다', async () => {
	const { open, base, advance, head, first, a } = await fixture();
	const server = open({ remote: null });
	await advance('수신하지 않음');
	for (const [input, status] of [
		[post({ action: 'sync' }, { 'sec-fetch-site': 'same-origin' }), 403],
		[post({ action: 'sync' }, { origin: 'https://other.invalid' }), 403],
		[post({ action: 'sync' }, { host: 'other.invalid' }), 403],
		[post({ action: 'sync' }, { 'x-hub-command-version': '0' }), 409],
		[post({ action: 'sync', root: first }), 400],
		[post('{"action":"shared","action":"sync"}'), 400],
		[post({ action: 'sync' }, { 'content-length': '3000000' }), 413]
	] as const) {
		const response = await server.transfer(input);
		expect(response.status).toBe(status);
		expect(readTransferCommandResponse(await response.json())).toMatchObject({ state: 'rejected' });
	}
	expect((await server.sync(new Request(syncUrl, { method: 'POST', headers: { origin: 'https://other.invalid' } }))).status).toBe(403);
	expect(await server.run()).toMatchObject({ state: 'disabled' });
	expect(await server.status()).toMatchObject({ sync: null });
	expect(await head()).toBe(base);
	expect((await a('rev-parse', 'origin/main')).trim()).toBe(base);
});

it('폴더 장애와 검사 실패는 라이브를 보존하고 브랜치 이동 뒤 중단은 다음 쓰기 전에 한 번만 게시한다', async () => {
	const { open, first, store, base, advance, head, policy, published } = await fixture();
	const tip = await advance('새 내용');
	const server = open();
	await rename(store, store + '-offline');
	expect(await server.run()).toMatchObject({ stage: 'download', problem: 'offline', retry: 'next' });
	expect(await head()).toBe(base);
	expect(JSON.stringify(await server.status())).not.toContain(store);
	await rename(store + '-offline', store);
	policy.valid = false;
	expect(await server.run()).toMatchObject({ stage: 'land', problem: 'validation', retry: 'manual' });
	expect(await readFile(join(first, 'article.txt'), 'utf8')).toBe('base\n');
	policy.valid = true;
	policy.interrupt = true;
	expect(await server.run()).toMatchObject({ stage: 'land', retry: 'recover' });
	expect(await head()).toBe(tip);
	expect(published).toEqual([]);
	expect(await server.status()).toMatchObject({ writeBlocked: true });
	await unlink(join(first, '.git/index.lock'));
	expect(await server.run()).toMatchObject({ state: 'synced', head: tip });
	expect(published).toEqual([tip]);
	expect(await server.status()).toMatchObject({ writeBlocked: false });
});

it('이미 받은 공유 실험의 설치가 중단돼도 같은 원격 커밋으로만 이어받는다', async () => {
	const { open, policy, advance, first, a } = await fixture();
	const tip = await advance('공유한 원본', 'trip');
	const server = open();
	await server.run();
	const take = () => server.experiment(post({ action: 'try', name: 'trip' }));
	policy.prepared = false;
	expect((await take()).status).toBe(409);
	expect((await a('rev-parse', 'trip')).trim()).toBe(tip);
	policy.prepared = true;
	const second = await take();
	expect(await second.json()).toMatchObject({ owner: 'files', commit: tip, root: first + '.workspaces/trip' });
});

it('준비가 끊긴 공유 실험의 원격 커밋이 바뀌면 옮길 폴더를 알리고 옮긴 뒤 새 커밋에서 연다', async () => {
	const { open, policy, advance, first, dir } = await fixture();
	await advance('처음 공유', 'trip');
	const server = open();
	await server.run();
	const take = () => server.experiment(post({ action: 'try', name: 'trip' }));
	policy.prepared = false;
	expect((await take()).status).toBe(409);
	policy.prepared = true;
	const next = await advance('다시 공유', 'trip');
	await server.run();
	const stopped = await take();
	expect(stopped.status).toBe(409);
	expect(await stopped.json()).toMatchObject({ message: expect.stringMatching(/\.workspaces\/trip.*옮긴 뒤.*hub try trip/) });
	await rename(first + '.workspaces/trip', join(dir, 'moved'));
	expect(await (await take()).json()).toMatchObject({ owner: 'files', commit: next });
});

it('충돌 실험을 준비하지 못하면 옮길 폴더를 서버 로그로 알리고 옮긴 뒤 같은 동기화로 이어 간다', async () => {
	const { open, policy, advance, first, dir, a } = await fixture();
	await writeFile(join(first, 'article.txt'), '이 기기');
	await a('commit', '-qam', '이 기기');
	const name = 'sync-' + (await advance('다른 기기')).slice(0, 12);
	const server = open();
	policy.prepared = false;
	expect(await server.run()).toMatchObject({ stage: 'conflict', problem: 'experiment' });
	const root = first + '.workspaces/' + name;
	await writeFile(join(root, 'note'), '사용자의 글');
	const log = vi.spyOn(console, 'error').mockImplementation(() => {});
	policy.prepared = true;
	expect(await server.run()).toMatchObject({ stage: 'conflict', problem: 'experiment', experiment: null });
	expect(log).toHaveBeenCalledWith(expect.stringMatching(/\.workspaces\/sync-.*옮긴 뒤.*hub sync/));
	log.mockRestore();
	await rename(root, join(dir, 'moved'));
	expect(await server.run()).toMatchObject({ stage: 'conflict', problem: 'merge', experiment: name });
	expect(await readFile(join(dir, 'moved/note'), 'utf8')).toBe('사용자의 글');
});

it('충돌 실험의 따라잡기 중에는 공유를 차단하고 해결을 반영한 뒤 자동으로 올린다', async () => {
	const { open, first, a, advance, bare, head } = await fixture();
	await writeFile(join(first, 'article.txt'), '이쪽\n');
	await a('commit', '-qam', '이쪽 변경');
	const original = await head();
	const remote = await advance('저쪽\n');
	const previous = open();
	const report = await previous.run();
	await previous.close();
	const server = open({ quietMs: 20 });
	expect(await server.status()).toMatchObject({ sync: { report: { stage: 'conflict', retry: 'land' } } });
	expect(report).toMatchObject({ stage: 'conflict', retry: 'land', remote });
	const name = report.experiment;
	if (!name) throw new Error('충돌 실험 이름이 없습니다.');
	const root = join(first + '.workspaces', name);
	expect((await commandCheckout(root, process.env))?.checkout.commit).toBe(remote);
	expect((await server.experiment(post({ action: 'try', name }))).status).toBe(200);
	const here = async () => ({ branch: name, checkout: (await commandCheckout(root, process.env))?.checkout });
	const cursor = await here();
	expect(await (await server.experiment(post({ action: 'catchup', ...cursor }))).json()).toMatchObject({ active: true });
	expect((await server.transfer(post({ action: 'share', ...cursor }))).status).toBe(409);
	expect(await server.run()).toEqual(report);
	expect(await head()).toBe(original);
	await writeFile(join(root, 'article.txt'), '함께\n');
	expect((await server.experiment(post({ action: 'resolve', ...cursor, choice: 'current', force: false, path: 'article.txt' }))).status).toBe(200);
	expect((await server.experiment(post({ action: 'save', ...cursor }))).status).toBe(200);
	expect((await server.land(post(await here()))).status).toBe(200);
	const landed = await head();
	await expect.poll(async () => (await bare('rev-parse', 'main')).trim(), { timeout: 10000 }).toBe(landed);
	expect(await bare('show', 'main:article.txt')).toBe('함께\n');
});

it('재시작해도 마지막 성공 시각과 검사 중단을 유지하고 원격 확인을 예약한다', async () => {
	const { open, policy, advance, head, base } = await fixture();
	const first = open({ now: () => 12345 });
	expect(await first.run()).toMatchObject({ state: 'synced' });
	const remote = await advance('재개될 때까지 대기');
	policy.valid = false;
	expect(await first.run()).toMatchObject({ retry: 'manual' });
	await first.close();
	policy.valid = true;
	const { ticks, clock } = manualClock();
	const server = open({ clock });
	await server.ready;
	expect(await server.status()).toMatchObject({
		sync: { lastSyncedAt: new Date(12345).toISOString(), report: { retry: 'manual', problem: 'validation' } }
	});
	expect([...ticks.values()]).toEqual([300_000]);
	expect(await head()).toBe(base);
	expect(await server.run()).toMatchObject({ state: 'synced', head: remote });
	expect(ticks.size).toBe(1);
});

it.each([
	{ at: '가져오기', cut: 'remote', incoming: true, report: { state: 'stopped', stage: 'fetch', problem: 'fetch' } },
	{ at: '매체 받기', cut: 'store', incoming: true, report: { state: 'stopped', stage: 'download', problem: 'offline' } },
	{ at: '매체 올리기', cut: 'store', incoming: false, report: { state: 'unpublished', stage: 'upload', problem: 'offline' } }
] as const)('$at 중 연결이 끊기면 알리고 저장은 받으며, 재시작한 뒤에도 주기마다 시도해 연결되면 손대지 않아도 끝낸다', async (
	{ cut, incoming, report }
) => {
	const { open, config, advance, a, bare, base, first, head, ...repos } = await fixture();
	const lost = incoming ? await advance('끊긴 동안 온 변경') : base;
	const path = repos[cut];
	let connected = false;
	await rename(path, path + '-offline');
	const { ticks, clock, expire } = manualClock();
	// 받을 매체가 없는 회차는 저장소를 받기에서 먼저 연다. 올리기에서 처음 끊긴 상태만 받기를 통과시켜 만든다.
	const media = incoming ? config.media : {
		...config.media, download: async (objects: Parameters<typeof config.media.download>[0]) => {
			if (connected) await config.media.download(objects);
		}
	};
	const options = { clock, media, intervalMs: 300_000, quietMs: 5000 };
	const failure = { sync: { running: false, report: { ...report, retry: 'next' } }, writeBlocked: false };
	let server = open(options);
	await server.ready;
	/** 원격이 끊겼을 때만 주기와 따로 답하는지 묻는 예약이 하나 더 있다. */
	const lostRemote = cut === 'remote' ? [300_000, 30_000] : [300_000];
	/** 회차 하나를 주기의 만료로만 시작한다. */
	const round = async (expected: object, waits: number[]) => {
		expire(300_000);
		await expect.poll(server.status, { timeout: 10_000 }).toMatchObject(expected);
		await expect.poll(() => [...ticks.values()]).toEqual(waits);
	};
	expect([...ticks.values()]).toEqual([300_000]);
	await round(failure, lostRemote);

	const name = 'local';
	expect((await server.experiment(post({ action: 'try', name }))).status).toBe(200);
	const root = first + '.workspaces/' + name;
	const here = async () => ({ branch: name, checkout: (await commandCheckout(root, process.env))?.checkout });
	await writeFile(join(root, 'note.txt'), '끊긴 동안의 편집');
	expect((await server.experiment(post({ action: 'save', ...await here() }))).status).toBe(200);
	expect((await server.land(post(await here()))).status).toBe(200);
	expect(await a('show', 'main:note.txt')).toBe('끊긴 동안의 편집');
	const landed = await head();
	expect([...ticks.values()]).toEqual(lostRemote);
	await round(failure, lostRemote);
	expect(await head()).toBe(landed);

	await server.close();
	expect(ticks.size).toBe(0);
	server = open(options);
	await server.ready;
	expect(await server.status()).toMatchObject(failure);
	expect([...ticks.values()]).toEqual(lostRemote);
	await rename(path + '-offline', path);
	connected = true;
	await round({ sync: { running: false, report: { state: 'synced', retry: 'none' } } }, [300_000]);
	const tip = await head();
	expect((await bare('rev-parse', 'main')).trim()).toBe(tip);
	expect((await a('merge-base', landed, tip)).trim()).toBe(landed);
	expect((await a('merge-base', lost, tip)).trim()).toBe(lost);
});

it('원격이 연결만 받고 답하지 않는 동안에도 저장과 반영을 받는다. 끊기면 다시 묻지 않고 알리고, 답하면 그사이의 반영까지 올린다', async () => {
	const { open, advance, head, a, bare, first, ...repos } = await fixture();
	const lost = await advance('답이 없는 동안 온 변경');
	const remote = await silentRemote({ a, ...repos });
	const { ticks, clock } = manualClock();
	const server = open({ clock, intervalMs: 300_000, quietMs: 5000 });
	await server.ready;
	/** 실험을 만들어 저장하고 반영한다. 셋 다 쓰기 차례를 거친다 */
	const land = async (name: string) => {
		expect((await server.experiment(post({ action: 'try', name }))).status).toBe(200);
		const root = first + '.workspaces/' + name;
		const here = async () => ({ branch: name, checkout: (await commandCheckout(root, process.env))?.checkout });
		await writeFile(join(root, name + '.txt'), '답을 기다리는 동안의 편집');
		expect((await server.experiment(post({ action: 'save', ...await here() }))).status).toBe(200);
		expect((await server.land(post(await here()))).status).toBe(200);
		expect(await server.status()).toMatchObject({ sync: { running: true }, writeBlocked: false });
		return head();
	};

	const cut = server.run();
	await expect.poll(remote.asked, { timeout: 10_000 }).toEqual(['git-upload-pack']);
	const before = await land('before');
	await remote.open('cut');
	expect(await cut).toMatchObject({ state: 'stopped', stage: 'fetch', problem: 'fetch', retry: 'next', head: before });
	// 답이 없다는 것을 안 뒤에는 쓰기 차례 안에서 또 묻지 않는다. 물으면 저장이 그 시한만큼 또 기다린다
	expect(await remote.asked()).toEqual(['git-upload-pack']);
	expect([...ticks.values()]).toEqual([300_000, 30_000]);

	await remote.shut('cut');
	const slow = server.run();
	await expect.poll(remote.asked, { timeout: 10_000 }).toHaveLength(2);
	const after = await land('after');
	await remote.open('answer');
	expect(await slow).toMatchObject({ state: 'synced', retry: 'none' });
	const tip = await head();
	expect((await bare('rev-parse', 'main')).trim()).toBe(tip);
	for (const commit of [lost, before, after]) expect((await a('merge-base', commit, tip)).trim()).toBe(commit);
});

it('끊긴 동안에는 회차 없이 원격이 답하는지만 묻고, 답하면 주기를 기다리지 않고 그사이의 반영을 올린다', async () => {
	const { open, head, a, bare, first, ...repos } = await fixture();
	const remote = await silentRemote({ a, ...repos });
	const { ticks, clock, expire } = manualClock();
	const server = open({ clock, intervalMs: 300_000, quietMs: 5000 });
	await server.ready;
	const waits = () => [...ticks.values()];
	const stopped = { sync: { running: false, report: { state: 'stopped', stage: 'fetch', problem: 'fetch', retry: 'next' } } };
	await remote.open('cut');
	expect(await server.run()).toMatchObject(stopped.sync.report);
	expect(waits()).toEqual([300_000, 30_000]);

	// 답을 기다리는 동안에도 쓰기 차례를 잡지 않아 실험을 만들고 저장하고 반영한다
	await remote.shut('cut');
	expire(30_000);
	await expect.poll(remote.asked, { timeout: 10_000 }).toHaveLength(2);
	const name = 'plane';
	expect((await server.experiment(post({ action: 'try', name }))).status).toBe(200);
	const root = first + '.workspaces/' + name;
	const here = async () => ({ branch: name, checkout: (await commandCheckout(root, process.env))?.checkout });
	await writeFile(join(root, 'plane.txt'), '비행기에서 쓴 글');
	expect((await server.experiment(post({ action: 'save', ...await here() }))).status).toBe(200);
	expect((await server.land(post(await here()))).status).toBe(200);
	expect(await server.status()).toMatchObject({ ...stopped, writeBlocked: false });
	const log = vi.spyOn(console, 'warn').mockReturnValue();
	await remote.open('cut');
	await expect.poll(waits).toEqual([300_000, 30_000]);
	expect(await server.status()).toMatchObject(stopped);
	expect(log).not.toHaveBeenCalled();
	log.mockRestore();
	expect(await remote.asked()).toHaveLength(2);

	await remote.shut('cut');
	await remote.open('answer');
	expire(30_000);
	await expect.poll(server.status, { timeout: 10_000 }).toMatchObject({ sync: { running: false, report: { state: 'synced' } } });
	expect((await bare('rev-parse', 'main')).trim()).toBe(await head());
	expect(await bare('show', 'main:plane.txt')).toBe('비행기에서 쓴 글');
	expect(waits()).toEqual([300_000]);
});

it('원격의 답을 기다리는 중에 서버를 끄면 묻던 일을 끊고 끝난다. 답을 기다리던 ssh도 남기지 않는다', async () => {
	const { open, a, ...repos } = await fixture();
	const remote = await silentRemote({ a, ...repos });
	const { ticks, clock, expire } = manualClock();
	const server = open({ clock });
	await server.ready;
	await remote.open('cut');
	await server.run();
	await remote.shut('cut');
	expire(30_000);
	await expect.poll(remote.asked, { timeout: 10_000 }).toHaveLength(2);
	expect(await remote.held()).toBe(1);
	await server.close();
	expect(ticks.size).toBe(0);
	expect(await remote.asked()).toHaveLength(2);
	expect(await remote.held()).toBe(0);
});

it.each(['main이 없으면', '받을 커밋이 깨졌으면'])('목록은 답하는 원격에 %s 회차를 짧게 되풀이하지 않다가, 끊겼던 연결이 돌아오면 바로 올린다', async (why) => {
	const { open, a, bare, head, advance, ...repos } = await fixture();
	await advance('다른 기기의 변경');
	const remote = await silentRemote({ a, ...repos });
	const blob = (await bare('rev-parse', 'main:article.txt')).trim();
	const object = join(repos.remote, 'objects', blob.slice(0, 2), blob.slice(2));
	const breaks = why.startsWith('main')
		? { on: () => bare('branch', '-m', 'main', 'away'), off: () => bare('branch', '-m', 'away', 'main') }
		: { on: () => rename(object, object + '.away'), off: () => rename(object + '.away', object) };
	const { ticks, clock, expire } = manualClock();
	const server = open({ clock, intervalMs: 300_000 });
	await server.ready;
	const waits = () => [...ticks.values()];
	/** 다음 물음과 그 답으로 시작한 회차가 모두 끝날 때까지 원격에 물은 횟수 */
	const next = async () => {
		const before = (await remote.asked()).length;
		expire(30_000);
		await expect.poll(waits, { timeout: 10_000 }).toEqual([300_000, 30_000]);
		return (await remote.asked()).length - before;
	};
	await breaks.on();
	await remote.open('answer');
	expect(await server.run()).toMatchObject({ stage: 'fetch', problem: 'fetch', retry: 'next' });
	expect(await next()).toBeGreaterThan(1);
	// 그 뒤로는 묻기만 한다. 회차가 돌면 한 번보다 많이 묻는다
	for (let again = 0; again < 3; again++) expect(await next()).toBe(1);

	await remote.shut('answer');
	await remote.open('cut');
	expect(await next()).toBe(1);
	await breaks.off();
	await remote.shut('cut');
	await remote.open('answer');
	expire(30_000);
	await expect.poll(server.status, { timeout: 10_000 }).toMatchObject({ sync: { running: false, report: { state: 'synced' } } });
	expect((await bare('rev-parse', 'main')).trim()).toBe(await head());
});

it.each(['쓰기 표시가 사라지면', '훅 설정이 바뀌면'])('원격 주소를 읽는 사이에 %s 그 주소에 연결하지 않는다', async (why) => {
	const { open, a, dir, first, ...repos } = await fixture();
	const remote = await silentRemote({ a, dir, ...repos });
	const { ticks, clock, expire } = manualClock();
	const server = open({ clock, intervalMs: 300_000 });
	await server.ready;
	await remote.open('cut');
	expect(await server.run()).toMatchObject({ problem: 'fetch', retry: 'next' });
	const git = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8', env: { PATH: process.env.PATH } }).trim();
	const marker = join(first, '.git/presentation-hub-writer');
	const [change, done] = why.startsWith('쓰기 표시')
		? [`mv '${marker}' '${marker}.away'`, () => !existsSync(marker)]
		: [`'${git}' -C '${first}' config core.hooksPath '${dir}'`, () => readFileSync(join(first, '.git/config'), 'utf8').includes('hooksPath')];
	await writeFile(join(dir, 'ssh/bin/git'), `#!/bin/sh
case " $* " in *' get-url '*) [ -e '${dir}/changed' ] || { : > '${dir}/changed'; ${change}; };; esac
exec '${git}' "$@"
`, { mode: 0o755 });
	await remote.shut('cut');
	expire(30_000);
	await expect.poll(done).toBe(true);
	await expect.poll(() => [...ticks.values()]).toEqual([300_000, 30_000]);
	await new Promise((resolve) => { setTimeout(resolve, 500); });
	expect(await remote.asked()).toHaveLength(1);
});

it.each([
	'쓰기 표시가 사라졌으면', '같은 자리에 다른 폴더가 놓였으면', '라이브에 바깥 수정이 생겼으면', '회차 기록이 손상됐으면', '추적 브랜치가 커밋을 가리키지 않으면'
])('끊긴 동안 %s 원격이 답하는지도 묻지 않는다', async (why) => {
	const { open, a, first, ...repos } = await fixture();
	const remote = await silentRemote({ a, ...repos });
	const { ticks, clock, expire } = manualClock();
	const server = open({ clock, intervalMs: 300_000 });
	await server.ready;
	await remote.open('cut');
	expect(await server.run()).toMatchObject({ problem: 'fetch', retry: 'next' });
	expect([...ticks.values()]).toEqual([300_000, 30_000]);
	await remote.shut('cut');
	const marker = join(first, '.git/presentation-hub-writer');
	if (why.startsWith('쓰기 표시')) await rename(marker, marker + '.away');
	else if (why.startsWith('라이브')) await writeFile(join(first, 'article.txt'), '바깥 수정');
	else if (why.startsWith('회차 기록')) {
		await writeFile(join(first, '.git', 'hub-sync-' + createHash('sha256').update('origin').digest('hex') + '.json'), '{');
	} else if (why.startsWith('추적')) await a('update-ref', 'refs/remotes/origin/main', (await a('rev-parse', 'HEAD:article.txt')).trim());
	else {
		await rename(first, first + '-away');
		await cp(first + '-away', first, { recursive: true });
	}
	const log = vi.spyOn(console, 'warn').mockReturnValue();
	expire(30_000);
	await new Promise((resolve) => { setTimeout(resolve, 1000); });
	// 몇 시간씩 이어질 수 있어 물을 때마다 까닭을 적지 않는다
	expect(log).not.toHaveBeenCalled();
	log.mockRestore();
	expect(await remote.asked()).toHaveLength(1);
	// 까닭이 풀리면 주기를 기다리지 않고 이어서 묻는다
	expect([...ticks.values()]).toEqual([300_000, 30_000]);
	if (!why.startsWith('라이브')) return;
	await writeFile(join(first, 'article.txt'), 'base\n');
	expire(30_000);
	await expect.poll(remote.asked, { timeout: 10_000 }).toHaveLength(2);
});

it('원격이 로그인을 거절하면 주기까지 다시 묻지 않는다', async () => {
	const { open, a, dir, ...repos } = await fixture();
	const remote = await silentRemote({ a, dir, ...repos });
	const { ticks, clock, expire } = manualClock();
	const server = open({ clock, intervalMs: 300_000 });
	await server.ready;
	await writeFile(join(dir, 'ssh/bin/ssh'), '#!/bin/sh\necho "git@hub.invalid: Permission denied (publickey)." >&2\nexit 255\n');
	expect(await server.run()).toMatchObject({ problem: 'fetch', retry: 'next' });
	expire(30_000);
	await expect.poll(() => [...ticks.values()]).toEqual([300_000]);
	await new Promise((resolve) => { setTimeout(resolve, 500); });
	expect([...ticks.values()]).toEqual([300_000]);
	expect(await remote.asked()).toEqual([]);
});

it.each(['쓰기 표시가 사라진', '바깥 수정이 남은', '끊긴 반영을 마치지 못한'])('서버를 켠 뒤에 %s 라이브의 회차는 원격에 묻지 않고 바로 끝난다', async (why) => {
	const { open, advance, first, policy, ...repos } = await fixture();
	const server = open();
	await server.ready;
	const marker = join(first, '.git/presentation-hub-writer');
	if (why === '쓰기 표시가 사라진') await rename(marker, marker + '.away');
	else if (why === '바깥 수정이 남은') await writeFile(join(first, 'article.txt'), '바깥 수정');
	else {
		await advance('게시하다 끊긴 변경');
		policy.interrupt = true;
		expect(await server.run()).toMatchObject({ stage: 'land', retry: 'recover' });
	}
	const remote = await silentRemote(repos);
	const log = vi.spyOn(console, 'warn').mockReturnValue();
	onTestFinished(() => log.mockRestore());
	expect((await server.transfer(post({ action: 'sync' }))).status).toBe(409);
	expect(await remote.asked()).toEqual([]);
	// 한 회차에서 같은 까닭을 되풀이해 적지 않는다
	expect(log.mock.calls.length).toBeLessThanOrEqual(1);
});

it('추적 브랜치가 커밋을 가리키지 않으면 원격에 묻지 않고 가져오기 실패로 끝낸다', async () => {
	const { open, a, ...repos } = await fixture();
	const server = open();
	await server.ready;
	await a('update-ref', 'refs/remotes/origin/main', (await a('rev-parse', 'HEAD:article.txt')).trim());
	const remote = await silentRemote({ a, ...repos });
	expect(await server.run()).toMatchObject({ state: 'stopped', stage: 'fetch', problem: 'fetch', retry: 'next' });
	expect(await remote.asked()).toEqual([]);
});

it('원격에 묻는 사이에 쓰기 표시가 사라지면 답이 와도 라이브를 옮기지 않는다', async () => {
	const { open, advance, first, base, head, a, ...repos } = await fixture();
	await advance('묻는 사이에 온 변경');
	const refs = await a('for-each-ref');
	const remote = await silentRemote({ a, ...repos });
	const round = open().transfer(post({ action: 'sync' }));
	await expect.poll(remote.asked, { timeout: 10_000 }).toHaveLength(1);
	const marker = join(first, '.git/presentation-hub-writer');
	await rename(marker, marker + '.away');
	await remote.open('answer');
	expect((await round).status).toBe(409);
	expect(await head()).toBe(base);
	expect(await a('for-each-ref')).toBe(refs);
});

/** 받을 커밋을 원격에 두고, 회차가 원격에 묻는 동안 서버를 끈다. 받아야 할 커밋과 동기화를 요청한 쪽이 받은 답을 준다 */
async function closeDuringRound({ open, advance, ...repos }: Awaited<ReturnType<typeof fixture>>, closing = () => {}) {
	const tip = await advance('끄는 사이에 온 변경');
	const remote = await silentRemote(repos);
	const server = open();
	const round = server.transfer(post({ action: 'sync' }));
	await expect.poll(remote.asked, { timeout: 10_000 }).toHaveLength(1);
	closing();
	const closed = server.close();
	await remote.open('answer');
	const [answer] = await Promise.all([round, closed]);
	return { tip, answer };
}

it('서버를 끄느라 반영하지 못한 회차는 사람을 기다리지 않는다. 다시 켠 서버가 예약한 회차로 마저 받는다', async () => {
	const repos = await fixture();
	const { open, head, base, policy } = repos;
	// 서버는 회차를 기다리는 동안 게시와 빌드를 먼저 닫는다
	const { tip, answer } = await closeDuringRound(repos, () => { policy.publishing = false; });
	expect(await head()).toBe(base);
	// 기록하지 않아도 요청한 쪽에는 어디서 멈췄는지 답한다
	expect(await answer.json()).toMatchObject({ report: { state: 'stopped', stage: 'land', retry: 'manual' } });

	policy.publishing = true;
	const { ticks, clock, expire } = manualClock();
	const server = open({ clock, intervalMs: 300_000 });
	await server.ready;
	expect([...ticks.values()]).toEqual([300_000]);
	expire();
	await expect.poll(server.status, { timeout: 10_000 }).toMatchObject({ sync: { running: false, report: { state: 'synced', retry: 'none' } } });
	expect(await head()).toBe(tip);
});

it('서버를 끄는 동안 끝까지 마친 회차는 기록한다. 다시 켠 서버가 마지막으로 성공한 시각을 안다', async () => {
	const repos = await fixture();
	const { tip } = await closeDuringRound(repos);
	expect(await repos.head()).toBe(tip);
	const server = repos.open();
	await server.ready;
	expect(await server.status()).toMatchObject({ sync: { report: { state: 'synced' }, lastSyncedAt: expect.any(String) } });
});

it.each(['my.remote', 'origin/main'])('쓸 수 없는 원격 이름 %s은 실행하지 못한 까닭으로 남고 다음 상태도 읽힌다', async (remote) => {
	const { open, a, first, base, head, config } = await fixture();
	// 이름이 경로로 쓰이면 이 파일 아래를 읽으려다 실패한다.
	await a('update-ref', 'refs/remotes/origin/main', base);
	const server = open({ ...config, remote });
	expect(await server.run()).toMatchObject({ state: 'stopped', stage: 'fetch', problem: 'fetch', retry: 'manual' });
	const failed = { state: 'stopped', stage: 'fetch', problem: 'fetch' };
	expect(await server.status()).toMatchObject({ sync: { pending: false, report: failed } });
	expect(await head()).toBe(base);
	// 뒤이어 저장해도 보내지 못한 변경이 있다고만 더하고 멈춘 까닭은 남긴다.
	await writeFile(join(first, 'article.txt'), '이 기기');
	await a('commit', '-qam', '이 기기');
	expect(await server.status()).toMatchObject({ sync: { pending: true, report: failed } });
});

it('연결하기 전에 드러난 원격 설정 오류는 주기로 되풀이하지 않고 사람이 다시 요청할 때까지 멈춘다', async () => {
	const { open, a, base, head } = await fixture();
	await a('remote', 'remove', 'origin');
	const { ticks, clock } = manualClock();
	const server = open({ clock });
	expect(await server.run()).toMatchObject({ state: 'stopped', stage: 'fetch', problem: 'fetch', retry: 'manual' });
	expect(ticks.size).toBe(0);
	expect(await head()).toBe(base);
});

it('라이브에 바깥 수정이 남으면 새 공유 실험을 받지 않고 기존 실험의 저장은 계속한다', async () => {
	const { open, advance, first, a } = await fixture();
	const server = open();
	const take = (name: string) => server.experiment(post({ action: 'try', name }));
	expect((await take('local')).status).toBe(200);
	const root = first + '.workspaces/local';
	const checkout = (await commandCheckout(root, process.env))?.checkout;
	await advance('공유된 편집', 'remote');
	await server.run();
	await writeFile(join(first, 'article.txt'), '별도 수정');
	expect((await take('remote')).status).toBe(409);
	expect(await a('branch', '--list', 'remote')).toBe('');
	expect((await take('local')).status).toBe(200);
	await writeFile(join(root, 'article.txt'), '미반영 실험 변경');
	expect((await server.experiment(post({ action: 'save', branch: 'local', checkout }))).status).toBe(200);
	expect((await a('rev-parse', 'local')).trim()).not.toBe(checkout?.commit);
	expect(await a('show', 'local:article.txt')).toBe('미반영 실험 변경');
	expect(await readFile(join(first, 'article.txt'), 'utf8')).toBe('별도 수정');
});

it('원본이 빠지면 미게시 커밋을 유지하고 보충 뒤 CLI와 화면 요청이 한 번에 같은 커밋을 올린다', async () => {
	const { open, first, a, bare, base, head, store, config } = await fixture();
	const bytes = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="321" height="17"/>');
	const sha256 = createHash('sha256').update(bytes).digest('hex');
	const part = sha256.slice(0, 2);
	const meta = join(first, 'media/meta', part);
	await mkdir(meta, { recursive: true });
	await writeFile(join(meta, sha256 + '.json'), JSON.stringify({ sha256, size: bytes.length, type: 'image/svg+xml' }));
	await a('add', 'media');
	await a('commit', '-qm', '원본을 보내기 전');
	const tip = await head();
	const ready = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	let uploads = 0;
	const server = open({ media: {
		...config.media,
		upload: async (objects) => {
			if (++uploads === 2) {
				ready.resolve();
				await release.promise;
			}
			await config.media.upload(objects);
		}
	} });
	expect(await server.run()).toMatchObject({
		state: 'unpublished', stage: 'upload', problem: 'transfer', retry: 'next', head: tip
	});
	expect(await head()).toBe(tip);
	expect((await bare('rev-parse', 'main')).trim()).toBe(base);
	const device = join(first, '.git/hub/media/objects', part);
	await mkdir(device, { recursive: true });
	await writeFile(join(device, sha256), bytes);
	const cli = server.run();
	try {
		await Promise.race([ready.promise, cli.then(() => { throw new Error('전송을 재시도하지 않았습니다.'); })]);
		const web = server.sync(new Request(syncUrl, { method: 'POST', headers: { origin } }));
		expect(await server.status()).toMatchObject({ sync: { running: true, report: { state: 'unpublished' } } });
		expect((await bare('rev-parse', 'main')).trim()).toBe(base);
		release.resolve();
		expect(await cli).toMatchObject({ state: 'synced', head: tip });
		expect(await (await web).json()).toMatchObject({ sync: { running: false, report: { state: 'synced' } } });
	} finally {
		release.resolve();
	}
	// 앞 회차는 차례를 잡기 전에 실패해 한 번, 합류한 회차는 차례를 잡기 전과 뒤에 한 번씩이다.
	expect(uploads).toBe(3);
	expect((await bare('rev-parse', 'main')).trim()).toBe(tip);
	expect(await readFile(join(store, 'objects', part, sha256))).toEqual(bytes);
});

it('다른 저장소나 바뀐 실험 커밋을 보낸 공유 요청은 미저장 편집을 건드리지 않는다', async () => {
	const { open, first, a, bare } = await fixture();
	const server = open();
	const branch = 'draft';
	expect((await server.experiment(post({ action: 'try', name: branch }))).status).toBe(200);
	const root = first + '.workspaces/' + branch;
	const here = await commandCheckout(root, process.env);
	if (!here) throw new Error('작업 사본의 커밋이 없습니다.');
	await writeFile(join(root, 'article.txt'), '편집 중');
	for (const checkout of [
		{ ...here.checkout, repository: 'f'.repeat(64) },
		{ ...here.checkout, commit: 'a'.repeat(40) }
	]) {
		expect((await server.transfer(post({ action: 'share', branch, checkout }))).status).toBe(409);
	}
	expect((await a('rev-parse', branch)).trim()).toBe(here.checkout.commit);
	expect(await a('show', branch + ':article.txt')).toBe('base\n');
	expect(await bare('branch', '--list', branch)).toBe('');
	expect(await readFile(join(root, 'article.txt'), 'utf8')).toBe('편집 중');
});

it.each(['hub-sync-', 'hub-check-'])('실행 도중 바뀐 %s 기록은 덮어쓰지 않고 원격 동작도 중단한다. 다시 켰을 때 손상된 것은 회차 기록만 막는다', async (prefix) => {
	const { open, first, base, advance, head, ...repos } = await fixture();
	const previous = open();
	expect(await previous.run()).toMatchObject({ state: 'synced' });
	const remote = await silentRemote(repos);
	await remote.open('answer');
	const slot = createHash('sha256').update('origin').digest('hex');
	const path = join(first, '.git', prefix + slot + '.json');
	const broken = '{"version":1,"version":2}';
	await writeFile(path, broken);
	await advance('아직 받지 말 것');
	for (const start of prefix === 'hub-sync-' ? [() => previous, () => open()] : [() => previous]) {
		const server = start();
		expect(await server.run()).toMatchObject({ state: 'stopped', problem: 'journal', retry: 'manual' });
		expect(await readFile(path, 'utf8')).toBe(broken);
		expect(await head()).toBe(base);
		expect(await remote.asked()).toEqual([]);
		await server.close();
	}
	if (prefix === 'hub-sync-') return;
	// 다시 검사할 때만 정하는 보조 기록이므로 깨졌으면 없는 것으로 본다
	const server = open();
	expect(await server.run()).toMatchObject({ state: 'synced' });
	expect(await head()).not.toBe(base);
	await server.close();
});

it('다른 기기에서 지운 최종본은 충돌 실험을 합칠 때 함께 지우고, 그 실험에서 고친 최종본은 막는다', async () => {
	const { open, first, a, b, advance } = await fixture();
	const [gone, kept] = ['2026-12-28-1a2b3c4d', '2026-12-29-5e6f7a8b'].map((id) => 'finals/' + id);
	for (const folder of [gone, kept]) {
		await mkdir(join(first, folder), { recursive: true });
		await writeFile(join(first, folder, 'deck.html'), '구운 덱');
	}
	await a('add', '-A');
	await a('commit', '-qm', '최종본');
	await a('push', '-q', 'origin', 'main');
	await b('pull', '-q', '--ff-only', 'origin', 'main');
	await writeFile(join(first, 'article.txt'), '이쪽\n');
	await a('commit', '-qam', '이쪽 변경');
	await b('rm', '-rq', gone);
	await advance('저쪽\n');
	const server = open();
	const { experiment: name } = await server.run();
	if (!name) throw new Error('충돌 실험 이름이 없습니다.');
	const root = join(first + '.workspaces', name);
	const send = async (action: string, more: object = {}) =>
		server.experiment(post({ action, branch: name, checkout: (await commandCheckout(root, process.env))?.checkout, ...more }));
	expect((await server.experiment(post({ action: 'try', name }))).status).toBe(200);
	expect(await (await send('catchup')).json()).toMatchObject({ active: true });
	await writeFile(join(root, 'article.txt'), '함께\n');
	expect((await send('resolve', { choice: 'current', force: false, path: 'article.txt' })).status).toBe(200);
	await writeFile(join(root, kept, 'deck.html'), '실험에서 고친 것');
	expect((await send('save')).status).toBe(200);
	const land = async () => server.land(post({ branch: name, checkout: (await commandCheckout(root, process.env))?.checkout }));
	const refused = await land();
	expect(refused.status).toBe(422);
	const { message } = await refused.json();
	expect(message).toContain('git restore --source=main -- ' + kept + ' 를');
	expect(message).not.toContain(gone);
	await a('-C', root, 'restore', '--source=main', '--', kept);
	expect((await send('save')).status).toBe(200);
	expect((await land()).status).toBe(200);
	expect((await a('ls-tree', '-r', '--name-only', 'HEAD', 'finals')).trim()).toBe(kept + '/deck.html');
	expect(await a('show', 'HEAD:' + kept + '/deck.html')).toBe('구운 덱');
});

it('검사 빌드 시간 초과는 다시 시작해도 자동으로 재시도하고 같은 원격 커밋을 한 번만 반영한다', async () => {
	const { open, policy, advance, head, base, published } = await fixture();
	const remote = await advance('바꾸지 않고 다시 검사할 원문');
	policy.check = true;
	const builder = vi.spyOn(child, 'runJsonChild').mockResolvedValueOnce({
		ok: false, message: 'private path', timedOut: true, lingering: null
	});
	onTestFinished(() => builder.mockRestore());
	const first = open();
	expect(await first.run()).toMatchObject({ stage: 'land', problem: 'prepare', retry: 'next', remote });
	expect(await head()).toBe(base);
	await first.close();
	const { clock, ticks, expire } = manualClock();
	const server = open({ clock });
	await server.ready;
	expect([...ticks.values()]).toEqual([300_000]);
	expect(builder).toHaveBeenCalledTimes(1);
	policy.check = false;
	expire(300_000);
	await expect.poll(async () => (await server.status()).sync.report, { timeout: 30_000 }).toMatchObject({ state: 'synced' });
	expect(await head()).toBe(remote);
	expect(published).toEqual([remote]);
});

it('실제로 받은 컴파일 거절은 같은 커밋을 자동으로 다시 검사하지 않는다', async () => {
	const { open, policy, advance, head, base } = await fixture();
	const remote = await advance('검사에서 거절할 원문');
	const { clock, ticks, expire } = manualClock();
	policy.check = true;
	const builder = vi.spyOn(child, 'runJsonChild').mockResolvedValue({
		ok: true, value: { ok: false, errors: [{ rule: 'compile-failed', scene: null, message: '문법 오류' }] }
	});
	onTestFinished(() => builder.mockRestore());
	const server = open({ clock });
	expect(await server.run()).toMatchObject({ stage: 'land', problem: 'validation', retry: 'manual', remote });
	expect([...ticks.values()]).toEqual([300_000]);
	expire();
	await expect.poll(() => ticks.size, { timeout: 10_000 }).toBe(1);
	expect(builder).toHaveBeenCalledTimes(1);
	expect(await head()).toBe(base);
});

it('원격에서 검사 오류를 고친 첫 주기에만 다시 받고 같은 판을 확인할 때는 원격 추적 목록을 옮기지 않는다', async () => {
	const { open, advance, head, base, policy, a, published } = await fixture();
	const bad = await advance('검사가 거절할 변경');
	policy.valid = false;
	const saved = open();
	expect(await saved.run()).toMatchObject({ problem: 'validation', remote: bad });
	await saved.close();
	policy.valid = true;
	const { clock, expire, ticks } = manualClock();
	const server = open({ clock });
	await server.ready;
	expire();
	await expect.poll(() => ticks.size, { timeout: 10_000 }).toBe(1);
	expect(await head()).toBe(base);
	const fixed = await advance('원격에서 수정');
	expect((await a('rev-parse', 'origin/main')).trim()).toBe(bad);
	expire();
	await expect.poll(head, { timeout: 20_000 }).toBe(fixed);
	await server.close();
	expect(published).toEqual([fixed]);
}, 60_000);

it.each(['옛 기록', '새 판'])('검사에서 멈춘 뒤 %s이면 같은 원격도 한 번 더 검사하고 같은 허브로 다시 시작하면 기다린다', async (how) => {
	const { open, first, advance, policy, base, head } = await fixture();
	const remote = await advance('내용 오류');
	policy.valid = false;
	const one = open({ revision: 'a'.repeat(40) });
	expect(await one.run()).toMatchObject({ problem: 'validation', remote });
	await one.close();
	const slot = createHash('sha256').update('origin').digest('hex');
	const receipt = join(first, '.git', 'hub-check-' + slot + '.json');
	if (how === '옛 기록') await unlink(receipt);
	const revision = (how === '옛 기록' ? 'a' : 'b').repeat(40);
	for (const again of [true, false]) {
		const { clock, ticks, expire } = manualClock();
		const server = open({ clock, revision });
		await server.ready;
		policy.valid = !again;
		expect([...ticks.values()]).toEqual([300_000]);
		expire();
		await expect.poll(() => ticks.size, { timeout: 20_000 }).toBe(1);
		expect((await server.status()).sync.report.problem).toBe('validation');
		expect(await head()).toBe(base);
		expect(JSON.parse(await readFile(receipt, 'utf8')).revision).toBe(revision);
		await server.close();
	}
}, 60_000);

it('끄면서 중단된 검사 결과는 기록하지 않고 이전 성공 시각을 지킨다', async () => {
	const repos = await fixture();
	const one = repos.open({ now: () => 1111 });
	expect((await one.run()).state).toBe('synced');
	await one.close();
	const builder = vi.spyOn(child, 'runJsonChild').mockResolvedValueOnce({
		ok: false, message: '중단', timedOut: true, lingering: null
	});
	onTestFinished(() => builder.mockRestore());
	const { answer } = await closeDuringRound(repos, () => { repos.policy.check = true; });
	expect(await answer.json()).toMatchObject({ report: { problem: 'prepare', retry: 'next' } });
	const again = repos.open();
	await again.ready;
	expect(await again.status()).toMatchObject({ sync: { report: { state: 'synced' }, lastSyncedAt: new Date(1111).toISOString() } });
}, 60_000);

it('재시작해도 중단 대기 배수를 기억하고 대기 중 새 원격을 보면 즉시 검사한다', async () => {
	const { open, advance, head, policy, published } = await fixture();
	await advance('검사를 마치지 못한 변경');
	policy.check = true;
	const builder = vi.spyOn(child, 'runJsonChild').mockResolvedValue({
		ok: false, message: '중단', timedOut: true, lingering: null
	});
	onTestFinished(() => builder.mockRestore());
	const server = open();
	for (let i = 0; i < 3; i++) expect(await server.run()).toMatchObject({ problem: 'prepare', retry: 'next' });
	await server.close();
	const { clock, ticks, expire } = manualClock();
	const next = open({ clock });
	await next.ready;
	for (let i = 0; i < 2; i++) {
		expect([...ticks.values()]).toEqual([300_000]);
		expire();
		await expect.poll(() => ticks.size, { timeout: 10_000 }).toBe(1);
		expect(builder).toHaveBeenCalledTimes(3);
	}
	const fixed = await advance('새 변경');
	policy.check = false;
	expire();
	await expect.poll(head, { timeout: 20_000 }).toBe(fixed);
	await next.close();
	expect(published).toEqual([fixed]);
}, 90_000);

it('원격을 읽지 못한 뒤 재시작해도 같은 변경에 대한 검사 중단 대기를 이어 간다', async () => {
	const { open, first, advance, policy, a, remote } = await fixture();
	await advance('같은 변경');
	policy.check = true;
	const builder = vi.spyOn(child, 'runJsonChild').mockResolvedValue({
		ok: false, message: '중단', timedOut: true, lingering: null
	});
	onTestFinished(() => builder.mockRestore());
	const before = open();
	expect(await before.run()).toMatchObject({ problem: 'prepare', retry: 'next' });
	await a('remote', 'set-url', 'origin', join(first, 'gone'));
	expect(await before.run()).toMatchObject({ problem: 'fetch', retry: 'next' });
	await before.close();
	await a('remote', 'set-url', 'origin', remote);
	const { clock, ticks, expire } = manualClock();
	const next = open({ clock });
	expect(await next.run()).toMatchObject({ problem: 'prepare', retry: 'next' });
	expire(300_000);
	await expect.poll(() => ticks.size, { timeout: 20_000 }).toBe(1);
	expect(builder).toHaveBeenCalledTimes(2);
	expire(300_000);
	await expect.poll(() => builder.mock.calls.length, { timeout: 20_000 }).toBe(3);
}, 60_000);

it('사전 병합 예외를 기록하고 재시작 뒤에도 수동 재시도를 기다린다', async () => {
	const { open, first, a, head, advance } = await fixture();
	const remote = await advance('원격 변경');
	await writeFile(join(first, 'mine.txt'), '내 변경');
	await a('add', 'mine.txt');
	await a('commit', '-qm', '내 변경');
	const server = open();
	await server.ready;
	const initial = await head();
	const expected = { state: 'stopped', stage: 'land', problem: 'invalid', retry: 'manual' };
	const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
	const old = process.env.TMPDIR;
	try {
		vi.stubEnv('TMPDIR', join(first, '없는 폴더'));
		expect(await server.run()).toMatchObject({ ...expected, head: initial, remote });
		expect(warn).toHaveBeenCalledWith(expect.stringContaining('failed: sync'));
	} finally {
		vi.stubEnv('TMPDIR', old);
		warn.mockRestore();
	}
	expect((await server.status()).sync.report).toMatchObject(expected);
	await server.close();
	expect((await open().status()).sync.report).toMatchObject(expected);
	expect(await head()).toBe(initial);
});

it('인덱스 잠금 뒤 재개한 게시가 최종본 목록을 한 번만 갱신한다', async () => {
	const { open, first, second, b, advance, policy } = await fixture();
	const finalsChanged = vi.fn();
	await mkdir(join(second, 'finals/saved'), { recursive: true });
	await writeFile(join(second, 'finals/saved/info'), '최종본');
	await b('add', 'finals');
	const head = await advance('최종본과 함께 변경');
	const server = open({}, undefined, first, finalsChanged);
	policy.interrupt = true;
	expect(await server.run()).toMatchObject({ retry: 'recover' });
	expect(finalsChanged).not.toHaveBeenCalled();
	await unlink(join(first, '.git/index.lock'));
	expect(await server.run()).toMatchObject({ state: 'synced', head });
	expect(await server.run()).toMatchObject({ state: 'synced', head });
	expect(finalsChanged).toHaveBeenCalledOnce();
});

it('차례 밖에서 라이브 커밋을 읽지 못하면 원격 변경을 보류하고 실패를 기록한다', async () => {
	const { open, advance, head } = await fixture();
	const initial = await head();
	const remote = await advance('원격 변경');
	const original = transaction.openWriteTransaction;
	const failure = Object.assign(new Error('읽지 못한 경로'), { code: 'EIO' });
	const start = vi.spyOn(transaction, 'openWriteTransaction').mockImplementationOnce(async (...args) => ({
		...await original(...args), head: async () => { throw failure; }
	}));
	const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
	const expected = { state: 'stopped', stage: 'land', problem: 'invalid', retry: 'manual' };
	try {
		const server = open();
		expect(await server.run()).toMatchObject({ ...expected, head: null, remote });
		expect(warn).toHaveBeenCalledOnce();
		expect(warn).toHaveBeenCalledWith(expect.stringContaining('failed: sync · EIO'));
		expect((await server.status()).sync.report).toMatchObject(expected);
		await server.close();
	} finally {
		start.mockRestore();
		warn.mockRestore();
	}
	expect(await head()).toBe(initial);
	const next = open();
	expect((await next.status()).sync.report).toMatchObject(expected);
	expect(await next.run()).toMatchObject({ state: 'synced', head: remote });
});

it('라이브 브랜치가 바뀌거나 HEAD가 분리돼도 쓰기 제한과 조회 실패를 함께 알린다', async () => {
	const { open, a } = await fixture();
	const server = open();
	await server.run();
	for (const args of [['-qc', 'other'], ['--detach', '-q']]) {
		await a('switch', ...args);
		const reply = await server.sync(new Request(syncUrl));
		expect.soft(reply.status).toBe(200);
		expect.soft(await reply.json()).toMatchObject({ writeBlocked: true, sync: { pending: null, report: null } });
	}
	await a('switch', '-q', 'main');
	expect(await server.status()).toMatchObject({ sync: { pending: false, report: { state: 'synced' } } });
});

it('받은 커밋이 이미 추적 브랜치에 있으면 기록 전과 재시작 뒤 모두 전송 대기에서 뺀다', async () => {
	const { open, a, advance } = await fixture();
	const server = open();
	await server.run();
	const incoming = await advance('받은 커밋');
	await advance('뒤이어 받은 커밋');
	await a('fetch', '-q', 'origin');
	await a('merge', '-q', '--ff-only', incoming);
	expect.soft(await server.status()).toMatchObject({ sync: { pending: false } });
	await a('merge', '-q', '--ff-only', 'origin/main');
	expect.soft(await server.status()).toMatchObject({ sync: { pending: false } });
	await server.close();
	await a('pack-refs', '--all');
	const next = open();
	expect.soft(await next.status()).toMatchObject({ sync: { pending: false, report: null } });
	await a('commit', '--allow-empty', '-qm', '새 저장');
	expect(await next.status()).toMatchObject({ sync: { pending: true, report: null } });
});

it('같은 라이브를 확인하는 탭은 조회를 공유하고 새 커밋 뒤에는 앞의 성공을 쓰지 않는다', async () => {
	const { open, first, a } = await fixture();
	const server = open();
	await server.run();
	await server.close();
	const { openSyncHistory } = await import('../../src/slices/content-landing/sync-history.server.ts');
	const gitDir = join(first, '.git');
	const history = await openSyncHistory({ root: first, gitDir, commonDir: gitDir, branch: 'main' }, 'origin');
	const checkout = await import('../../src/slices/content-landing/checkout.server.ts');
	const read = vi.spyOn(checkout, 'readHead');
	onTestFinished(() => read.mockRestore());
	const tabs = () => Promise.all([history.pending(), history.pending(), history.pending()]);
	expect(await tabs()).toEqual([false, false, false]);
	expect(read).not.toHaveBeenCalled();
	await a('commit', '--allow-empty', '-qm', '변경');
	expect(await tabs()).toEqual([true, true, true]);
	expect(read).toHaveBeenCalledTimes(1);
	await a('push', '-q', 'origin', 'main');
	expect(await tabs()).toEqual([false, false, false]);
});
