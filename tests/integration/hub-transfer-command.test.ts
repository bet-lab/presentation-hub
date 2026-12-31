/** 빌드한 CLI와 합성 Git 워크트리. 서버 대역은 원격에 접속하지 않고 정확한 요청과 재시도 횟수를 확인한다. */
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { createServer, type ServerResponse } from 'node:http';
import { dirname, join, relative } from 'node:path';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { HUB } from '../helpers/build.ts';
import { contentRepo, gitIn } from '../helpers/content-repo.ts';
import { run } from '../helpers/hub-commands.ts';
import { inWriteQueue } from '../../src/platform/write-queue.server.ts';
import { readTransferCommand } from '../../src/slices/content-landing/command-transfer.wire.ts';
import { runExperimentMedia } from '../../src/slices/content-landing/experiment-media.server.ts';
import { createExperimentOwner, prepareWriter, HUB_COMMAND_VERSION } from '../../src/slices/content-landing/index.server.ts';
import { verifyExperimentMedia } from '../../src/slices/media/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { deviceMedia, metaPath, objectAt, sha256 } from '../helpers/media-add.ts';

const repo = await contentRepo();
const branch = 'my-figures';
const root = await repo.addWorktree('content.workspaces/' + branch, branch);
const cwd = join(root, 'decks');
const repository = createHash('sha256').update(join(repo.root, '.git')).digest('hex');
const head = (await gitIn(root)('rev-parse', 'HEAD')).trim();
const saved = 'd'.repeat(40);
const synced = { state: 'synced', stage: 'done', problem: null, retry: 'none', head: saved, remote: saved, experiment: null };
const calls: { url?: string; method?: string; body: Record<string, unknown> | null; origin?: string; version?: string | string[] }[] = [];
let origin: string;
let version: string;
let reply: (res: ServerResponse, body: unknown) => void | Promise<void>;
const json = (res: ServerResponse, data: unknown, status = 200) => {
	res.writeHead(status, { 'content-type': 'application/json' });
	res.end(JSON.stringify(data));
};
const accept = (data: unknown, status?: number) => {
	reply = (res) => json(res, data, status);
};
const server = createServer(async (req, res) => {
	const chunks: Buffer[] = [];
	for await (const chunk of req) chunks.push(Buffer.from(chunk));
	const raw = Buffer.concat(chunks).toString();
	const body = raw ? JSON.parse(raw) : null;
	calls.push({ url: req.url, method: req.method, body, origin: req.headers.origin, version: req.headers['x-hub-command-version'] });
	if (req.url === '/api/hub/command-version') json(res, { version });
	else await reply(res, body);
});
beforeAll(async () => {
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	const address = server.address();
	if (!address || typeof address === 'string') throw new Error('포트를 확인할 수 없습니다.');
	origin = 'http://127.0.0.1:' + address.port;
});
beforeEach(() => {
	calls.length = 0;
	version = HUB_COMMAND_VERSION;
	accept({ state: 'sync', report: synced });
});
afterAll(async () => {
	await new Promise<void>((resolve) => server.close(() => resolve()));
	await repo.cleanup();
});

const cli = (args: string[], folder = cwd, url = origin) =>
	run(process.execPath, [join(HUB, 'build/hub.js'), '--server', url, ...args], folder);

it('라이브 동기화와 공유 목록은 사본 없이 실행하고 전송할 원격을 지정하지 않는다', async () => {
	const result = await cli(['sync'], repo.root);
	expect(result.code).toBe(0);
	expect(result.output).toContain(saved);
	expect(calls[0]).toMatchObject({ method: 'GET', url: '/api/hub/command-version' });
	expect(calls[1]).toEqual({
		method: 'POST', url: '/api/hub/transfer', version: HUB_COMMAND_VERSION, origin, body: { action: 'sync' }
	});
	const experiments = [{ name: 'my-scenes', commit: saved }];
	accept({ state: 'shared', experiments });
	const shared = await cli(['shared'], repo.root);
	expect(shared.code).toBe(0);
	expect(JSON.parse(shared.output)).toEqual({ experiments });
	expect(calls[3]?.body).toEqual({ action: 'shared' });
});

it('share는 기존 사본의 전체 커밋으로 요청하고 저장 후 공유한 커밋을 출력한다', async () => {
	accept({ state: 'share', report: { ...synced, experiment: branch } });
	const shared = await cli(['share']);
	expect(shared.code).toBe(0);
	expect(shared.output).toContain(branch);
	expect(shared.output).toContain(saved);
	expect(calls[1]?.body).toEqual({ action: 'share', branch, checkout: { repository, commit: head } });
	expect((await gitIn(root)('rev-parse', 'HEAD')).trim()).toBe(head);
	accept({ state: 'share', report: { ...synced, experiment: 'other' } });
	expect((await cli(['share'])).code).toBe(1);
});

it('중단·충돌·복구와 올리지 못한 커밋은 다음 행동을 구분해 알린다', async () => {
	const reports = [
		[{ state: 'disabled', stage: 'disabled', problem: null, retry: 'none', head: null, remote: null }, '설정'],
		[{ state: 'stopped', stage: 'conflict', problem: 'merge', retry: 'land', experiment: 'sync-a' }, 'hub try sync-a'],
		[{ state: 'stopped', stage: 'land', problem: 'recovery', retry: 'recover' }, '복구'],
		[{ state: 'stopped', stage: 'land', problem: 'prepare', retry: 'next' }, '다음 자동 동기화에서 다시 시도합니다.'],
		[{ state: 'stopped', stage: 'land', problem: 'validation', retry: 'manual' }, '문제를 고친 뒤 hub sync를 다시 실행하세요.'],
		[{ state: 'unpublished', stage: 'upload', problem: 'offline', retry: 'next' }, '매체 저장소'],
		[{ state: 'unpublished', stage: 'push', problem: 'ahead', retry: 'next' }, '다음 동기화']
	] as const;
	for (const [report, message] of reports) {
		accept({ state: 'sync', report: { ...synced, ...report } });
		const result = await cli(['sync']);
		expect(result.code).toBe(1);
		expect(result.output).toContain(message);
	}
});

it('불명확한 응답과 버전 불일치에서 자동 전송하거나 거절을 성공으로 오인하지 않는다', async () => {
	accept({ state: 'rejected', code: 'checkout', message: '저장소 불일치' }, 409);
	expect((await cli(['share'])).output).toContain('저장소 불일치');
	accept({ state: 'sync', report: { ...synced, remote: head } });
	expect((await cli(['sync'])).code).toBe(1);
	accept({ state: 'media-ready' });
	expect((await cli(['shared'])).code).toBe(1);
	reply = (res) => {
		res.writeHead(200, { 'content-type': 'application/json' });
		res.end('{"state":"rejected","state":"shared","experiments":[]}');
	};
	expect((await cli(['shared'])).code).toBe(1);
	reply = (res) => { res.destroy(); };
	expect((await cli(['share'])).code).toBe(1);
	version = '1';
	expect((await cli(['media', 'add', 'x.png'])).output).toContain('판이 다릅니다');
	expect(calls.filter((c) => c.method === 'POST')).toHaveLength(5);
});

it('다른 기기·라이브에서의 실험 명령, 잘못된 인자와 작업 내부 단계는 서버를 부르지 않는다', async () => {
	for (const args of [['sync'], ['share'], ['shared'], ['media', 'add', 'a']]) {
		expect((await cli(args, cwd, 'https://remote.test.ts.net')).code).toBe(1);
	}
	for (const args of [['share'], ['media', 'add', 'a']]) expect((await cli(args, repo.root)).code).toBe(1);
	for (const args of [
		['share', 'another'], ['sync', 'origin'], ['shared', 'other'], ['sync', '--force'], ['media', 'add'],
		['media', 'add', 'a', ''], ['media', 'remove', 'a'], ['media', 'add', '--content', '/'], ['media-begin']
	]) expect((await cli(args)).code).toBe(1);
	expect(calls).toEqual([]);
});

it('확정된 거절에 중단 기록이 없으면 목록을 고치라는 안내만 남긴다', async () => {
	accept({ state: 'rejected', code: 'media', message: '매체 목록을 확인하세요.' }, 409);
	const result = await cli(['media', 'add', 'x.png']);
	expect(result.code).toBe(1);
	expect(result.output).toContain('매체 목록을 확인하세요.');
	expect(result.output).not.toContain('같은 파일로 hub media add');
	expect(calls.map(({ body }) => body?.action)).toEqual([undefined, 'media-begin', 'media-cancel']);
});

it('다른 서버의 준비 응답만으로 파일을 만들지 않고 시작한 토큰만 취소한다', async () => {
	const source = join(HUB, 'tests/fixtures/media/dot.png');
	const git = gitIn(root);
	const previous = await git('status', '--porcelain');
	accept({ state: 'media-ready' });
	const result = await cli(['media', 'add', source, source]);
	expect(result.code).toBe(1);
	expect(result.output).toContain('같은 파일로 hub media add');
	const begin = calls[1]?.body;
	expect(begin).toEqual({ action: 'media-begin', branch, checkout: { repository, commit: head }, token: expect.stringMatching(/^[a-f0-9]{32}$/) });
	expect(calls[2]?.body).toEqual({ ...begin, action: 'media-cancel' });
	expect(calls).toHaveLength(3);
	expect(await git('status', '--porcelain')).toBe(previous);
});

it('관리 실험에 서로 다른 이름의 같은 그림과 덱 변경을 한 번에 저장한다', async () => {
	const home = dirname(repo.root);
	vi.stubEnv('HOME', home);
	vi.stubEnv('XDG_CONFIG_HOME', home);
	try {
		// HTTP의 배선만 대역으로 두고 대상 확인, 기록, 매체 변환과 커밋은 실제 경로로 처리한다.
		const writer = await prepareWriter({ hubRoot: HUB, contentRoot: repo.root }, { readCheckout });
		if ('message' in writer) throw new Error(writer.message);
		const owner = createExperimentOwner(HUB, { readCheckout, prepare: async () => true, resolving: async () => false });
		const tree = await inWriteQueue(() => owner.take(writer, 'photos'));
		if ('message' in tree) throw new Error(tree.message);
		reply = async (res, body) => {
			const command = readTransferCommand(body);
			if (!command || !('token' in command)) return json(res, {}, 400);
			const outcome = await inWriteQueue(() => runExperimentMedia(writer, command, {
				byName: owner.byName, recover: async () => null, pause: async () => {}, track: async () => {},
				verifyMediaAdd: (root, plan) => verifyExperimentMedia(root, plan, readCheckout)
			})).catch((error: Error) => ({ state: 'rejected', code: 'media', message: error.message }));
			json(res, outcome, outcome.state === 'rejected' ? 409 : 200);
		};
		const work = tree.root;
		const sub = join(work, 'decks');
		const git = gitIn(work);
		const before = await git('rev-parse', 'HEAD');
		const source = join(home, '한 장.png');
		const other = join(home, 'other.png');
		const image = await readFile(join(HUB, 'tests/fixtures/media/dot.png'));
		const hash = sha256(image);
		await writeFile(source, image);
		await writeFile(other, image);
		const path = 'decks/demo/deck.json';
		const text = (await readFile(join(work, path), 'utf8')).replace(/"title": "[^"]+"/, '"title": "내 그림"');
		await writeFile(join(work, path), text);
		const added = await cli(['media', 'add', relative(sub, source), other], sub);
		expect(added.code, added.output).toBe(0);
		expect(calls.slice(1).map((call) => call.body?.action)).toEqual(['media-begin', 'media-plan', 'media-finish']);
		expect(JSON.stringify(calls)).not.toContain(home);
		const commit = (await git('rev-parse', 'HEAD')).trim();
		for (const value of [commit, 'media:' + hash, '한 장.png', 'other.png']) expect(added.output).toContain(value);
		expect(await git('rev-parse', 'HEAD^')).toBe(before);
		const message = await git('log', '-1', '--format=%B');
		for (const file of ['한 장.png', 'other.png']) expect(message).toContain(file);
		expect(message).not.toContain(home);
		expect(await git('show', 'HEAD:' + path)).toContain('"title": "내 그림"');
		expect(await git('show', 'HEAD:' + metaPath(hash))).toContain(hash);
		expect(await readFile(objectAt(deviceMedia(repo.root), hash))).toEqual(image);
		expect(await git('status', '--porcelain')).toBe('');
		expect((await repo.git('rev-parse', 'HEAD')).trim()).toBe(head);
	} finally {
		vi.unstubAllEnvs();
	}
});
