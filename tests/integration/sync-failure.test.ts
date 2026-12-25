/** 동기화의 권한, 중단, 재개를 실제 Git·폴더·쓰기 큐에서 검증한다. 실패 지점은 검사·게시 포트로 만든다. */
import { mkdir, readFile, rename, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { delimiter, join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { syncPorts } from '../../src/apps/hub-server/sync-media.server.ts';
import {
	commandCheckout, createWriteService, readTransferCommandResponse, type SyncOptions, HUB_COMMAND_VERSION
} from '../../src/slices/content-landing/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { HUB } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';
import { syncRepos } from '../helpers/sync-repos.ts';

const origin = 'http://127.0.0.1:3075';
const headers = { origin, 'content-type': 'application/json', 'x-hub-command-version': HUB_COMMAND_VERSION };
const syncUrl = origin + '/api/hub/sync';

/** 요청에 폴더를 넣을 수 없다. 브랜치와 체크아웃 식별자만 전달한다. */
const post = (input: object | string, extra: Record<string, string> = {}) => new Request(origin + '/api/hub/transfer', {
	method: 'POST', headers: { ...headers, ...extra }, body: typeof input === 'string' ? input : JSON.stringify(input)
});

/** 관리 기록과 편집 링크를 실제로 준비한다. 장면의 유효성 판정과 게시 시점을 시험이 선택한다. */
async function fixture() {
	const repos = await syncRepos();
	const { dir, first, second, a, b, store, close } = repos;
	const hubRoot = join(dir, 'hub');
	await mkdir(hubRoot);
	await gitIn(hubRoot)('init', '-b', 'main');
	for (const file of ['node_modules', 'skills']) await symlink(join(HUB, file), join(hubRoot, file));
	const roots = { hubRoot, contentRoot: first };
	const config = syncPorts({ HUB_SYNC_REMOTE: 'origin', HUB_MEDIA_STORE: store }, roots);
	const policy = { valid: true, prepared: true, interrupt: false, publishing: true };
	const published: string[] = [];

	/** 원격에만 커밋을 만들고 두 번째 기기에서 보낸다. */
	async function advance(text: string, name = 'main') {
		await writeFile(join(second, 'article.txt'), text);
		await b('commit', '-qam', '다른 기기 변경');
		await b('push', '-q', 'origin', 'HEAD:refs/heads/' + name);
		return (await b('rev-parse', 'HEAD')).trim();
	}

	/** 같은 서버에서 CLI와 브라우저 상태가 한 회차를 함께 본다. */
	function open(overrides: Partial<SyncOptions> = {}, firstBuild?: () => Promise<void>) {
		const writes = createWriteService(roots, {
			readCheckout, firstBuild, validate: async () => true, sync: { ...config, ...overrides },
			experiments: {
				delayMs: 120000,
				prepare: async () => {
					if (!policy.prepared) throw new Error('설치 중단');
					return true;
				},
				authoring: async (commit) => ({ state: 'checked', commit, errors: [] }),
				builds: { pause: async () => {}, resume: async () => {}, errors: async () => [] }
			},
			landing: {
				withCandidate: async (commit, use) => {
					if (!policy.valid) return false;
					await use({ commit });
					return true;
				},
				publish: async (candidate, apply) => {
					if (!policy.publishing) throw new Error('게시 종료');
					if (policy.interrupt) {
						policy.interrupt = false;
						await writeFile(join(first, '.git/index.lock'), '');
					}
					if (await apply() !== true) return false;
					published.push(candidate.commit);
					return true;
				}
			}
		}, { testResources: true, localOrigin: origin });
		close.push(writes.close);
		const run = async () => {
			const response = await writes.transfer(post({ action: 'sync' }));
			const result = readTransferCommandResponse(await response.json());
			if (result?.state !== 'sync') throw new Error('동기화 응답 오류 ' + JSON.stringify(result));
			return result.report;
		};
		const status = async () => (await writes.sync(new Request(syncUrl))).json();
		return { ...writes, run, status };
	}
	const head = async () => (await a('rev-parse', 'HEAD')).trim();
	return { ...repos, open, advance, head, policy, published, config };
}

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

/** 예약한 시간과 신호를 붙잡아 두고, 시험이 정한 때에만 만료시킨다. */
function manualClock() {
	const ticks = new Map<() => void, number>();
	return {
		ticks,
		clock: (ms: number, tick: () => void) => {
			ticks.set(tick, ms);
			return () => { ticks.delete(tick); };
		},
		expire: () => {
			for (const tick of [...ticks.keys()]) {
				ticks.delete(tick);
				tick();
			}
		}
	};
}

it('재시작해도 마지막 성공 시각과 수동 중단을 유지하고 명시적 재시도로만 다시 켠다', async () => {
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
	expect(ticks.size).toBe(0);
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
	/** 회차 하나를 만료로만 시작한다. 끝난 뒤에는 다음 주기 하나만 남는다. */
	const round = async (expected: object) => {
		expect([...ticks.values()]).toEqual([300_000]);
		expire();
		await expect.poll(server.status, { timeout: 10_000 }).toMatchObject(expected);
		await expect.poll(() => [...ticks.values()]).toEqual([300_000]);
	};
	await round(failure);

	const name = 'local';
	expect((await server.experiment(post({ action: 'try', name }))).status).toBe(200);
	const root = first + '.workspaces/' + name;
	const here = async () => ({ branch: name, checkout: (await commandCheckout(root, process.env))?.checkout });
	await writeFile(join(root, 'note.txt'), '끊긴 동안의 편집');
	expect((await server.experiment(post({ action: 'save', ...await here() }))).status).toBe(200);
	expect((await server.land(post(await here()))).status).toBe(200);
	expect(await a('show', 'main:note.txt')).toBe('끊긴 동안의 편집');
	const landed = await head();
	await round(failure);
	expect(await head()).toBe(landed);

	await server.close();
	expect(ticks.size).toBe(0);
	server = open(options);
	await server.ready;
	expect(await server.status()).toMatchObject(failure);
	await rename(path + '-offline', path);
	connected = true;
	await round({ sync: { running: false, report: { state: 'synced', retry: 'none' } } });
	const tip = await head();
	expect((await bare('rev-parse', 'main')).trim()).toBe(tip);
	expect((await a('merge-base', landed, tip)).trim()).toBe(landed);
	expect((await a('merge-base', lost, tip)).trim()).toBe(lost);
});

/**
 * 원격을 ssh로 바꾸고 그 ssh를 시험이 맡는다. 연결은 받되 문을 열기 전에는 답하지 않는다. answer로 열면 이 시험의 원격 저장소로 이어 주고,
 * cut으로 열면 끊는다.
 */
async function silentRemote({ dir, a, remote }: Pick<Awaited<ReturnType<typeof syncRepos>>, 'dir' | 'a' | 'remote'>) {
	const at = (name: string) => join(dir, 'ssh', name);
	await mkdir(at('bin'), { recursive: true });
	await writeFile(at('asked'), '');
	// git은 원격에서 실행할 명령을 ssh의 마지막 인자로 준다
	await writeFile(at('bin/ssh'), `#!/bin/sh
for last; do :; done
service=\${last%% *}
echo "$service" >> '${at('asked')}'
while [ -d '${at('')}' ] && [ ! -e '${at('answer')}' ] && [ ! -e '${at('cut')}' ]; do sleep 0.02; done
[ -e '${at('answer')}' ] || exit 255
exec git "\${service#git-}" '${remote}'
`, { mode: 0o755 });
	vi.stubEnv('PATH', at('bin') + delimiter + process.env.PATH);
	// 시험이 중간에 실패해도 기다리던 회차가 바로 끝난다. 그사이 폴더가 지워지면 ssh 도 스스로 끝난다
	onTestFinished(() => writeFile(at('cut'), ''));
	await a('remote', 'set-url', 'origin', 'ssh://hub.invalid/local.git');
	return {
		/** 원격에 물은 명령을 물은 차례대로 */
		asked: async () => (await readFile(at('asked'), 'utf8')).split('\n').filter(Boolean),
		open: (how: 'answer' | 'cut') => writeFile(at(how), ''),
		shut: (how: 'answer' | 'cut') => unlink(at(how))
	};
}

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
	expect([...ticks.values()]).toEqual([300_000]);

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
	const { open, advance, first, base, head, ...repos } = await fixture();
	await advance('묻는 사이에 온 변경');
	const remote = await silentRemote(repos);
	const round = open().transfer(post({ action: 'sync' }));
	await expect.poll(remote.asked, { timeout: 10_000 }).toHaveLength(1);
	const marker = join(first, '.git/presentation-hub-writer');
	await rename(marker, marker + '.away');
	await remote.open('answer');
	expect((await round).status).toBe(409);
	expect(await remote.asked()).toHaveLength(1);
	expect(await head()).toBe(base);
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
	expect(uploads).toBe(2);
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

it('실행 도중 바뀌거나 재시작 때 손상된 회차 기록은 덮어쓰지 않고 원격 동작도 중단한다', async () => {
	const { open, first, base, advance, head, ...repos } = await fixture();
	const previous = open();
	expect(await previous.run()).toMatchObject({ state: 'synced' });
	const remote = await silentRemote(repos);
	await remote.open('answer');
	const slot = createHash('sha256').update('origin').digest('hex');
	const path = join(first, '.git', 'hub-sync-' + slot + '.json');
	const broken = '{"version":1,"version":2}';
	await writeFile(path, broken);
	await advance('아직 받지 말 것');
	for (const start of [() => previous, () => open()]) {
		const server = start();
		expect(await server.run()).toMatchObject({ state: 'stopped', problem: 'journal', retry: 'manual' });
		expect(await readFile(path, 'utf8')).toBe(broken);
		expect(await head()).toBe(base);
		expect(await remote.asked()).toEqual([]);
		await server.close();
	}
});

it('다른 기기에서 지운 최종본은 충돌 실험을 합칠 때 함께 지우고, 그 실험에서 고친 최종본은 막는다', async () => {
	const { open, first, second, a, b, advance } = await fixture();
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
	await rm(join(second, gone), { recursive: true });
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
	await gitIn(root)('restore', '--source=main', '--', kept);
	expect((await send('save')).status).toBe(200);
	expect((await land()).status).toBe(200);
	expect((await a('ls-tree', '-r', '--name-only', 'HEAD', 'finals')).trim()).toBe(kept + '/deck.html');
	expect(await a('show', 'HEAD:' + kept + '/deck.html')).toBe('구운 덱');
});
