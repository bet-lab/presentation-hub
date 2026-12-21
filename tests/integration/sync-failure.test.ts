/** 동기화의 권한, 중단, 재개를 실제 Git·폴더·쓰기 큐에서 검증한다. 실패 지점은 검사·게시 포트로 만든다. */
import { mkdir, readFile, rename, symlink, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { syncPorts } from '../../src/apps/hub-server/sync-media.server.ts';
import {
	commandCheckout, createWriteService, readTransferCommandResponse, type SyncOptions
} from '../../src/slices/content-landing/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { HUB } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';
import { syncRepos } from '../helpers/sync-repos.ts';

const origin = 'http://127.0.0.1:3075';
const headers = { origin, 'content-type': 'application/json', 'x-hub-command-version': '1' };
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
	const policy = { valid: true, prepared: true, interrupt: false };
	const published: string[] = [];

	/** 원격에만 커밋을 만들고 두 번째 기기에서 보낸다. */
	async function advance(text: string, name = 'main') {
		await writeFile(join(second, 'article.txt'), text);
		await b('commit', '-qam', '다른 기기 변경');
		await b('push', '-q', 'origin', 'HEAD:refs/heads/' + name);
		return (await b('rev-parse', 'HEAD')).trim();
	}

	/** 같은 서버에서 CLI와 브라우저 상태가 한 회차를 함께 본다. */
	function open(overrides: Partial<SyncOptions> = {}) {
		const writes = createWriteService(roots, {
			readCheckout, validate: async () => true, sync: { ...config, ...overrides },
			experiments: {
				delayMs: 120000, prepare: async () => policy.prepared,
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
	expect(await server.run()).toMatchObject({ stage: 'download', problem: 'offline', retry: 'manual' });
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

it('재시작해도 마지막 성공 시각과 수동 중단을 유지하고 명시적 재시도로만 다시 켠다', async () => {
	const { open, store, advance, head, base } = await fixture();
	const first = open({ now: () => 12345 });
	expect(await first.run()).toMatchObject({ state: 'synced' });
	await rename(store, store + '-offline');
	expect(await first.run()).toMatchObject({ retry: 'manual' });
	await first.close();
	await rename(store + '-offline', store);
	const remote = await advance('재개될 때까지 대기');
	const clocks = new Set<() => void>();
	const server = open({ clock: (_, tick) => {
		clocks.add(tick);
		return () => { clocks.delete(tick); };
	} });
	await server.ready;
	expect(await server.status()).toMatchObject({
		sync: { lastSyncedAt: new Date(12345).toISOString(), report: { retry: 'manual', problem: 'offline' } }
	});
	expect(clocks.size).toBe(0);
	expect(await head()).toBe(base);
	expect(await server.run()).toMatchObject({ state: 'synced', head: remote });
	expect(clocks.size).toBe(1);
});

it('라이브에 바깥 수정이 남으면 새 공유 실험을 받지 않고 기존 실험의 저장은 계속한다', async () => {
	const { open, advance, first, a, base } = await fixture();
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
	expect((await a('rev-parse', 'local')).trim()).not.toBe(base);
	expect(await readFile(join(first, 'article.txt'), 'utf8')).toBe('별도 수정');
});
