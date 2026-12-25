/** 빌드된 CLI와 합성 Git. 모든 전송은 이 시험에서 연 루프백 대역에만 도착한다. */
import { createHash } from 'node:crypto';
import { createServer, type ServerResponse } from 'node:http';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { HUB } from '../helpers/build.ts';
import { contentRepo, gitIn } from '../helpers/content-repo.ts';
import { run } from '../helpers/hub-commands.ts';
import { HUB_COMMAND_VERSION } from '../../src/slices/content-landing/index.server.ts';

const repo = await contentRepo();
const name = 'art-3';
const root = await repo.addWorktree('content.workspaces/' + name, name);
const cwd = join(root, 'decks');
const repository = createHash('sha256').update(join(repo.root, '.git')).digest('hex');
const commit = (await repo.git('rev-parse', 'HEAD')).trim();
const checkout = { repository, commit };
const token = 'a'.repeat(64);
const remote = 'd'.repeat(40);
const preview = { name, owner: 'files', commit, live: commit, dirty: true, changes: ['원고/한 장.json'], unlanded: 3, token };
const archive = { name, ref: 'refs/hub/trash/' + name + '/1000-' + 'c'.repeat(32), commit: 'e'.repeat(40), archivedAt: 1000 };
const restore = 'hub restore ' + archive.ref + ' ' + archive.commit;
const calls: { url?: string; method?: string; origin?: string; version?: string | string[]; body: Record<string, unknown> | null }[] = [];
let origin: string;
let version: string;
let reply: (res: ServerResponse, command: Record<string, unknown>) => void | Promise<void>;
const json = (res: ServerResponse, value: unknown, status = 200) => {
	res.writeHead(status, { 'content-type': 'application/json' });
	res.end(JSON.stringify(value));
};
const server = createServer(async (req, res) => {
	const chunks: Buffer[] = [];
	for await (const chunk of req) chunks.push(Buffer.from(chunk));
	const text = Buffer.concat(chunks).toString();
	const body = text ? JSON.parse(text) : null;
	calls.push({ url: req.url, method: req.method, origin: req.headers.origin, version: req.headers['x-hub-command-version'], body });
	if (req.url === '/api/hub/command-version' && version === 'duplicate') {
		res.writeHead(200, { 'content-type': 'application/json' });
		res.end('{"version":"3","version":"1"}');
	} else if (req.url === '/api/hub/command-version') json(res, { version });
	else await reply(res, body);
});
beforeAll(async () => {
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	const address = server.address();
	if (!address || typeof address === 'string') throw new Error('포트를 확인할 수 없습니다.');
	origin = 'http://127.0.0.1:' + address.port;
});
afterAll(async () => {
	await new Promise<void>((resolve) => server.close(() => resolve()));
	await repo.cleanup();
});
beforeEach(() => {
	version = HUB_COMMAND_VERSION;
	calls.length = 0;
	reply = (res, command) => {
		if (command.action === 'preview') json(res, { state: 'preview', preview, remote });
		else json(res, { state: 'dropped', archive, remote: command.remote === null ? 'kept' : 'deleted' });
	};
});
const cli = (args: string[], dir = cwd, url = origin) =>
	run(process.execPath, [join(HUB, 'build/hub.js'), '--server', url, ...args], dir);
const posts = () => calls.filter((call) => call.method === 'POST').map((call) => call.body);

it('현재 실험의 쓰는 주체·미저장 파일·미반영 수와 별도 원격 선택을 보인다. 비대화식 기본 실행은 거절한다', async () => {
	const result = await cli(['drop', '--preview']);
	expect(result.code, result.output).toBe(0);
	for (const text of ['파일 편집자', '미반영 커밋 3개', '미저장 변경 1개', '한 장.json', commit, token,
		'--delete-remote ' + remote, 'hub restore', 'Git이 무시']) expect(result.output).toContain(text);
	expect(calls[0]).toMatchObject({ url: '/api/hub/command-version', method: 'GET' });
	const body = { action: 'preview', name, checkout };
	expect(calls[1]).toEqual({ url: '/api/hub/drop', method: 'POST', origin, version: HUB_COMMAND_VERSION, body });
	expect((await cli(['drop'])).code).toBe(1);
	expect(posts()).toEqual([body, body]);
	expect(JSON.stringify(calls)).not.toContain(root);
});

it('다른 폴더에서 명시한 허브 실험은 토큰으로 로컬만 보관한다', async () => {
	reply = (res, command) => {
		if (command.action === 'preview') json(res, { state: 'preview', preview: { ...preview, owner: 'hub' }, remote });
		else json(res, { state: 'dropped', archive, remote: 'kept' });
	};
	const result = await cli(['drop', name, '--confirm', token], repo.root);
	expect(result.code, result.output).toBe(0);
	expect(result.output).toContain('쓰는 주체 허브');
	expect(result.output).toContain('HUB_SERVER=' + origin + ' ' + restore);
	expect(posts()).toEqual([{ action: 'preview', name, checkout: null }, { action: 'drop', name, checkout: null, token, remote: null }]);
});

it('확인 토큰·원격 커밋·이름·주체나 현재 사본의 커밋이 달라지면 실행하지 않는다', async () => {
	expect((await cli(['drop', '--confirm', 'b'.repeat(64)])).code).toBe(1);
	expect((await cli(['drop', '--confirm', token, '--delete-remote', 'b'.repeat(40)])).code).toBe(1);
	for (const changed of [{ name: 'other' }, { owner: 'hub' }, { commit: remote }]) {
		reply = (res) => json(res, { state: 'preview', preview: { ...preview, ...changed }, remote });
		expect((await cli(['drop', '--confirm', token])).code).toBe(1);
	}
	const changed = await repo.addWorktree('content.workspaces/raced', 'raced');
	reply = async (res) => {
		await gitIn(changed)('commit', '--allow-empty', '-m', 'changed');
		json(res, { state: 'preview', preview: { ...preview, name: 'raced' }, remote });
	};
	expect((await cli(['drop', '--confirm', token], changed)).code).toBe(1);
	expect(posts().map((c) => c?.action)).toEqual(Array(6).fill('preview'));
});

it('별도 확인한 공유 커밋만 보내고 원격 실패 시에도 로컬 보관본 복원 명령을 남긴다', async () => {
	const args = ['drop', '--confirm', token, '--delete-remote', remote];
	const result = await cli(args);
	expect(result.code, result.output).toBe(0);
	expect(posts()[1]).toEqual({ action: 'drop', name, checkout, token, remote });
	expect(result.output).toContain('공유 브랜치 삭제 완료');
	reply = (res, command) => json(res, command.action === 'preview'
		? { state: 'preview', preview, remote } : { state: 'dropped', archive, remote: 'failed' });
	const failed = await cli(args);
	expect(failed.code).toBe(1);
	expect(failed.output).toContain(restore);
	expect(failed.output).toContain('hub shared');
	expect(posts()).toHaveLength(4);
});

it('목록에서 고른 보관 ref와 커밋으로 정확한 이름에만 복원한다', async () => {
	reply = (res, command) => json(res, command.action === 'archives'
		? { state: 'archives', archives: [archive] } : { state: 'restored', name, commit: archive.commit });
	const list = await cli(['restore'], repo.root);
	expect(list.code, list.output).toBe(0);
	expect(list.output).toContain(restore);
	const args = ['restore', archive.ref, archive.commit];
	const result = await cli(args, repo.root);
	expect(result.code, result.output).toBe(0);
	expect(result.output).toContain('hub try ' + name);
	expect(posts()).toEqual([{ action: 'archives' }, { action: 'restore', ref: archive.ref, commit: archive.commit }]);
	for (const changed of [{ name: 'wrong' }, { commit }]) {
		reply = (res) => json(res, { state: 'restored', name, commit: archive.commit, ...changed });
		expect((await cli(args, repo.root)).code).toBe(1);
	}
});

it('다른 기기·버전 불일치·대상 없는 실행·잘못된 옵션과 복원 ref를 거절한다', async () => {
	for (const args of [
		['drop'], ['drop', 'main'], ['drop', name, 'extra'], ['drop', name, '--yes'], ['drop', name, '--force'],
		['drop', name, '--confirm', 'bad'], ['drop', name, '--confirm', token, '--preview'],
		['drop', name, '--confirm', token, '--confirm', token], ['drop', name, '--delete-remote', remote],
		['restore', archive.ref], ['restore', 'refs/heads/art', commit], ['restore', '--confirm', token], ['sync', '--preview']
	]) expect((await cli(args, repo.root)).code).toBe(1);
	for (const args of [['drop', '--preview'], ['restore']]) expect((await cli(args, cwd, 'https://else.ts.net')).code).toBe(1);
	expect(calls).toEqual([]);
	for (version of ['1', 'duplicate', '1'.repeat(5000)]) {
		expect((await cli(['drop', '--confirm', token])).code).toBe(1);
	}
	expect(posts()).toHaveLength(0);
});

it('중복 키·과대 응답·거절·전송 단절과 모순된 결과는 실패로 끝내고 실행 요청을 반복하지 않는다', async () => {
	const args = ['drop', '--confirm', token];
	const valid = JSON.stringify({ state: 'preview', preview, remote });
	for (const text of ['{"state":"archives",' + valid.slice(1), ' '.repeat(4 * 1024 * 1024) + valid]) {
		reply = (res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(text); };
		expect((await cli(args)).code).toBe(1);
	}
	reply = (res) => json(res, { state: 'rejected', code: 'stale', message: '파일 변경' }, 409);
	expect((await cli(args)).output).toContain('파일 변경');
	for (const outcome of [null, { state: 'dropped', archive, remote: 'deleted' }, { state: 'restored', name, commit }]) {
		reply = (res, command) => {
			if (command.action === 'preview') json(res, { state: 'preview', preview, remote });
			else if (!outcome) res.destroy();
			else json(res, outcome);
		};
		const result = await cli(args);
		expect(result.code).toBe(1);
		expect(result.output).toContain('다른 폴더에서 hub restore');
	}
	expect(posts().filter((c) => c?.action === 'drop')).toHaveLength(3);
});

it('실행 요청 중 작업 사본이 이동해도 보관 결과를 읽는다', async () => {
	const moved = await repo.addWorktree('content.workspaces/moving', 'moving');
	const copy = { ...archive, name: 'moving', ref: archive.ref.replace(name, 'moving') };
	reply = async (res, command) => {
		if (command.action === 'preview') return json(res, { state: 'preview', preview: { ...preview, name: 'moving' }, remote: null });
		await repo.git('worktree', 'move', moved, join(dirname(moved), '.moved'));
		json(res, { state: 'dropped', archive: copy, remote: 'kept' });
	};
	const result = await cli(['drop', '--confirm', token], join(moved, 'decks'));
	expect(result.code, result.output).toBe(0);
	expect(result.output).toContain('셸');
	expect(result.output).toContain(copy.ref);
});
