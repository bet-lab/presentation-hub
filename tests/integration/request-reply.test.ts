/** 공개 예제를 복사한 로컬 저장소와 빌드한 명령만 쓴다. 서버가 아닌 시험용 응답은 별도 포트에 둔다. */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { HUB, tempDir } from '../helpers/build.ts';
import { contentRepo, type ContentRepo } from '../helpers/content-repo.ts';

const home = await tempDir('ph-reply-home-');
const version = '/api/hub/command-version';
const endpoint = '/api/hub/request';
const id = '14901bed-10d1-45a3-9dfd-1fb2a3827302';
const deck = ['request', 'reply', 'demo'];
const library = ['request', 'reply', '--library'];
const args = [...deck, id, '--reply', '답'];
const tag = '"' + 'a'.repeat(64) + '"';
const old = { id, at: '2026-12-20T00:00:00.000Z', target: { segment: 'board-rules' }, text: '제목', status: 'open' };
let repo: ContentRepo;
let head: string;

beforeAll(async () => {
	vi.stubEnv('HOME', home.dir);
	vi.stubEnv('XDG_CONFIG_HOME', home.dir);
	vi.stubEnv('ORIGIN', undefined);
	repo = await contentRepo();
	head = (await repo.git('rev-parse', 'HEAD')).trim();
});

afterAll(async () => {
	vi.unstubAllEnvs();
	await repo?.cleanup();
	await home.cleanup();
});

function cli(url: string, argv: string[], cwd = repo.root, stdin?: string | Buffer) {
	return new Promise<{ code: number; output: string }>((resolve, reject) => {
		const child = execFile(process.execPath, [join(HUB, 'build/hub.js'), ...argv], {
			cwd, timeout: 45_000, env: { ...process.env, HUB_SERVER: url, GIT_DIR: join(home.dir, 'unrelated') }
		}, (error, stdout, stderr) => {
			const code = error ? error.code : 0;
			if (typeof code !== 'number') return reject(error);
			resolve({ code, output: stdout + stderr });
		});
		child.stdin?.end(stdin);
	});
}

type Call = {
	path?: string; method?: string; origin?: string; version?: string | string[]; match?: string;
	body: { action?: string } | null;
};

async function intercept(reply: (call: Call, res: ServerResponse) => void | Promise<void>) {
	const calls: Call[] = [];
	const server = createServer(async (req, res) => {
		const chunks: Buffer[] = [];
		for await (const chunk of req) chunks.push(chunk);
		const call: Call = {
			path: req.url, method: req.method, origin: req.headers.origin,
			version: req.headers['x-hub-command-version'], match: req.headers['if-match'],
			body: chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null
		};
		calls.push(call);
		await reply(call, res);
	});
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	const address = server.address();
	if (!address || typeof address === 'string') throw new Error('시험 포트를 찾을 수 없습니다.');
	const close = () => new Promise<void>((resolve) => server.close(() => resolve()));
	return { url: 'http://127.0.0.1:' + address.port, calls, close };
}

function json(res: ServerResponse, body: unknown, status = 200, etag = tag) {
	res.writeHead(status, { 'content-type': 'application/json', etag });
	res.end(JSON.stringify(body));
}

it('모의 서버에서 판·경로·출처와 읽은 파일의 강한 태그, 작업 사본의 실제 경로를 대조한다', async () => {
	const stub = await intercept(({ path, body }, res) => {
		if (path === version) return json(res, { version: '1' });
		if (body?.action === 'read') return json(res, { state: 'read', head, request: old });
		json(res, { state: 'saved', head: 'b'.repeat(40), request: { ...old, status: 'done', reply: '답' } }, 200, tag.replaceAll('a', 'b'));
	});
	try {
		const result = await cli(stub.url, args, join(repo.root, 'decks/demo'));
		expect(result.code, result.output).toBe(0);
		const common = {
			branch: 'main', root: repo.root, deck: 'demo', id,
			checkout: { commit: head, repository: createHash('sha256').update(join(repo.root, '.git')).digest('hex') }
		};
		const post = { method: 'POST', path: endpoint, origin: stub.url, version: '1' };
		expect(stub.calls).toEqual([
			{ method: 'GET', path: version, body: null },
			{ ...post, body: { ...common, action: 'read' } },
			{ ...post, match: tag, body: { ...common, action: 'reply', status: 'done', reply: '답' } }
		]);
	} finally {
		await stub.close();
	}
});

it('모의 서버에서 판이 다르거나 다른 요청·커밋·약한 태그가 오면 답을 보내지 않는다', async () => {
	for (const [v, request, commit, etag] of [
		['2', old, head, tag], ['1', { ...old, id: id.replace('1', '2') }, head, tag],
		['1', old, 'a'.repeat(40), tag], ['1', old, head, 'W/' + tag], ['1', old, head, '"abc"']
	] as const) {
		const stub = await intercept(({ path }, res) => {
			if (path === version) return json(res, { version: v });
			json(res, { state: 'read', head: commit, request }, 200, etag);
		});
		try {
			expect((await cli(stub.url, args)).code).toBe(1);
			expect(stub.calls.map((c) => c.path)).toEqual(v === '2' ? [version] : [version, endpoint]);
		} finally {
			await stub.close();
		}
	}
});

it('모의 서버의 412와 불명·누락·다른 답을 구별하고 재전송하지 않는다', async () => {
	for (const status of [412, 503, 200, 0]) {
		const stub = await intercept(({ path, body }, res) => {
			if (path === version) return json(res, { version: '1' });
			if (body?.action === 'read') return json(res, { state: 'read', head, request: old });
			if (!status) return void res.destroy();
			if (status === 200) return json(res, { state: 'saved', head, request: old });
			json(res, { state: status === 412 ? 'rejected' : 'unknown', code: 'changed', message: '확인' }, status);
		});
		try {
			const result = await cli(stub.url, args);
			expect(result.code).toBe(1);
			expect(result.output).toContain(status === 412 ? '다시 읽고' : '재전송하지 말고');
			expect(stub.calls.map((c) => c.body?.action)).toEqual([undefined, 'read', 'reply']);
		} finally {
			await stub.close();
		}
	}
});

it('모의 서버에 닿기 전에 잘못된 경로·옵션·상태·입력과 작업 사본 밖의 실행을 거절한다', async () => {
	const stub = await intercept((_, res) => json(res, {}));
	try {
		for (const argv of [
			[...deck, id], [...args, '--stdin'], [...args, '--reply', '둘'], [...args, '--library'],
			[...args, '--status', 'doing'], [...args, '--status', 'bad'], [...args, '--status', 'open'],
			[...args, 'extra'], [...deck, id, '--reply', '  '], [...deck, '../x', '--reply', '답'],
			['request', 'reply', '../demo', id, '--reply', '답'], [...library, '--reply', '답'],
			['save', '--stdin'], ['status', '--library'], [...args, '--server', 'https://other.test.ts.net']
		]) expect((await cli(stub.url, argv)).code, argv.join(' ')).toBe(1);
		for (const stdin of [' \n', Buffer.from([0xff]), 'x'.repeat(65536)]) {
			expect((await cli(stub.url, [...deck, id, '--stdin'], repo.root, stdin)).code).toBe(1);
		}
		expect((await cli(stub.url, args, home.dir)).code).toBe(1);
		expect(stub.calls).toEqual([]);
	} finally {
		await stub.close();
	}
});
