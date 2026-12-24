import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { HUB, tempDir } from '../helpers/build.ts';
import { HUB_COMMAND_VERSION } from '../../src/slices/content-landing/index.server.ts';

const run = promisify(execFile);
const HUB_COMMAND = join(HUB, 'build/hub.js');
const HEAD = '0123456789abcdef0123456789abcdef01234567';
const VERSION = '/api/hub/command-version';
const LAND = '/api/hub/land';
const fixture = await tempDir('ph-hub-command-');
const live = join(fixture.dir, 'content');
const worktree = join(fixture.dir, 'experiment with spaces');
const subfolder = join(worktree, 'subfolder');
const command = join(fixture.dir, 'hub');
const gitEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
const fixtureEnv = { ...gitEnv, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const git = async (cwd: string, ...args: string[]): Promise<string> =>
	(await run('git', args, { cwd, env: fixtureEnv, timeout: 5_000 })).stdout.trimEnd();

function commit(cwd: string, title: string): Promise<string> {
	return git(cwd, '-c', 'user.name=CLI test', '-c', 'user.email=cli@example.invalid',
		'commit', '--allow-empty', '-m', title);
}

beforeAll(async () => {
	await symlink(HUB_COMMAND, command);
	await mkdir(live);
	await git(live, 'init', '--initial-branch=main');
	await commit(live, 'initial');
	await git(live, 'worktree', 'add', '-b', 'study/charts', worktree);
	await commit(worktree, 'experiment');
	await mkdir(subfolder);
	await writeFile(join(subfolder, 'local.txt'), '미저장 변경');
});
afterAll(fixture.cleanup);

async function cli(args: string[], cwd = fixture.dir, env: NodeJS.ProcessEnv = {}, file = command) {
	try {
		const { stdout, stderr } = await run(file, args, {
			cwd,
			env: { ...gitEnv, HUB_SERVER: undefined, ...env },
			timeout: 15_000
		});
		return { code: 0, stdout, stderr };
	} catch (cause) {
		if (!(cause instanceof Error && 'code' in cause && typeof cause.code === 'number')) throw cause;
		const stdout = 'stdout' in cause ? String(cause.stdout) : '';
		const stderr = 'stderr' in cause ? String(cause.stderr) : '';
		return { code: cause.code, stdout, stderr };
	}
}

function json(response: ServerResponse, status: number, body: unknown): void {
	response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
	response.end(JSON.stringify(body));
}

type Seen = {
	method: string | undefined;
	path: string | undefined;
	headers: IncomingMessage['headers'];
	body: unknown;
};
type Reply = (seen: Seen, response: ServerResponse) => void;
const accept: Reply = (seen, response) => {
	if (seen.path === VERSION) json(response, 200, { version: HUB_COMMAND_VERSION });
	else json(response, 200, { state: 'landed', head: HEAD });
};

async function server(reply = accept) {
	const calls: Seen[] = [];
	const http = createServer(async (request, response) => {
		const chunks: Buffer[] = [];
		for await (const chunk of request) chunks.push(Buffer.from(chunk));
		const body = Buffer.concat(chunks).toString('utf8');
		const seen = { method: request.method, path: request.url, headers: request.headers, body: body ? JSON.parse(body) : null };
		calls.push(seen);
		reply(seen, response);
	});
	await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
	const address = http.address();
	if (address === null || typeof address === 'string') throw new Error('모의 API 포트가 없다');
	const url = `http://127.0.0.1:${address.port}`;
	const close = () => new Promise<void>((resolve, reject) => http.close((failure) => failure ? reject(failure) : resolve()));
	return { url, calls, close };
}

it('허브 폴더 밖의 실행 링크와 명시 주소에서 지정한 실험만 요청한다', async () => {
	const api = await server();
	try {
		const result = await cli(['--server', api.url, 'land', 'study/charts'], fixture.dir, { HUB_SERVER: '잘못된 주소' });
		expect(result).toEqual({ code: 0, stdout: expect.stringContaining(HEAD), stderr: '' });
		expect(api.calls.map(({ method, path, body }) => [method, path, body])).toEqual([
			['GET', VERSION, null], ['POST', LAND, { branch: 'study/charts' }]
		]);
		expect(api.calls[1]?.headers).toMatchObject({
			'content-type': 'application/json', 'x-hub-command-version': HUB_COMMAND_VERSION, origin: api.url
		});
	} finally {
		await api.close();
	}
});

it('작업 사본의 하위 폴더에서 현재 로컬 분기, 공용 Git 식별값과 커밋을 읽고 파일과 HEAD를 보존한다', async () => {
	const api = await server();
	try {
		const head = await git(worktree, 'rev-parse', 'HEAD');
		const oldLive = await git(live, 'rev-parse', 'HEAD');
		expect(oldLive).not.toBe(head);
		const status = await git(worktree, 'status', '--porcelain');
		await git(worktree, 'tag', 'study/charts');
		const repository = createHash('sha256').update(join(live, '.git')).digest('hex');
		const result = await cli(['land'], subfolder, { HUB_SERVER: api.url, GIT_DIR: join(live, '.git') });
		expect(result.code).toBe(0);
		expect(api.calls[1]?.body).toEqual({ branch: 'study/charts', checkout: { repository, commit: head } });
		expect(await git(worktree, 'rev-parse', 'HEAD')).toBe(head);
		expect(await git(live, 'rev-parse', 'HEAD')).toBe(oldLive);
		expect(await git(worktree, 'status', '--porcelain')).toBe(status);
		expect(await readFile(join(subfolder, 'local.txt'), 'utf8')).toBe('미저장 변경');
	} finally {
		await api.close();
	}
});

it('실험을 지정하지 않은 바깥 폴더·라이브와 잘못된 분기 인자는 요청을 보내지 않는다', async () => {
	const api = await server();
	try {
		for (const cwd of [fixture.dir, live]) {
			const result = await cli(['land'], cwd, { HUB_SERVER: api.url });
			expect(result.code).toBe(1);
			expect(result.stderr).toContain('실험 작업 사본');
		}
		for (const branch of ['main', '../study', 'study@{1}', '--force', 'refs/tags/study']) {
			expect((await cli(['land', branch], fixture.dir, { HUB_SERVER: api.url })).code).toBe(1);
		}
		expect(api.calls).toEqual([]);
	} finally {
		await api.close();
	}
});

it('판이 다른 서버나 쓰기 API가 없는 서버에는 조회만 한다', async () => {
	for (const [status, body, message] of [
		[200, { version: '1' }, '판이 다릅니다'],
		[404, { message: 'not found' }, 'CLI 판을 확인하지 못했습니다'],
		[200, { version: 1 }, 'CLI 판을 확인하지 못했습니다']
	] as const) {
		const api = await server((_, response) => json(response, status, body));
		try {
			const result = await cli(['land', 'study/charts'], fixture.dir, { HUB_SERVER: api.url });
			expect(result.code).toBe(1);
			expect(result.stderr).toContain(message);
			expect(api.calls.map(({ method, path }) => [method, path])).toEqual([['GET', VERSION]]);
		} finally {
			await api.close();
		}
	}
});

it('꺼진 서버에서는 연결 오류로 종료한다', async () => {
	const api = await server();
	await api.close();
	const result = await cli(['land', 'study/charts'], fixture.dir, { HUB_SERVER: api.url });
	expect(result.code).toBe(1);
	expect(result.stderr).toContain('연결하지 못했습니다');
	expect(api.calls).toEqual([]);
});

it('거절한 까닭의 줄을 나눠 찍고 그 밖의 제어 문자는 빈칸으로 바꾼다', async () => {
	const message = '검사를 통과하지 못했습니다.\n덱 talk · 3번 구간 · /props/title · 글\u001b[31m이어야 한다';
	const api = await server((seen, response) => seen.path === VERSION
		? json(response, 200, { version: HUB_COMMAND_VERSION })
		: json(response, 422, { state: 'rejected', code: 'validation', message }));
	try {
		const result = await cli(['--server', api.url, 'land', 'study/charts']);
		expect(result.code).toBe(1);
		expect(result.stderr).toBe(
			'hub: 반영 요청이 거절됐습니다 (422). 검사를 통과하지 못했습니다.\n덱 talk · 3번 구간 · /props/title · 글 [31m이어야 한다\n'
		);
	} finally {
		await api.close();
	}
});

it('Tailnet 주소에서는 실험을 명시하고 루프백 밖의 HTTP는 거절한다', async () => {
	const tailnet = await cli(['land'], subfolder, { HUB_SERVER: 'https://hub.test.ts.net' });
	expect(tailnet.code).toBe(1);
	expect(tailnet.stderr).toContain('서버의 실험을 지정하세요');
	const http = await cli(['land', 'study/charts'], subfolder, { HUB_SERVER: 'http://hub.test.ts.net' });
	expect(http.code).toBe(1);
	expect(http.stderr).toContain('루프백 또는 Tailnet HTTPS');
});

it('서버가 보낸 거절과 이미 포함된 커밋의 상태를 전달한다', async () => {
	for (const [status, body, code, message] of [
		[409, { state: 'rejected', code: 'merge', message: '실험에서 충돌을 푸세요.' }, 1, '실험에서 충돌을 푸세요.'],
		[200, { state: 'unchanged', head: HEAD }, 0, '이미 포함되어 있습니다']
	] as const) {
		const api = await server((seen, response) => {
			if (seen.path === VERSION) accept(seen, response);
			else json(response, status, body);
		});
		try {
			const result = await cli(['land', 'study/charts'], fixture.dir, { HUB_SERVER: api.url });
			expect(result.code).toBe(code);
			expect(result.stdout + result.stderr).toContain(message);
			expect(api.calls).toHaveLength(2);
		} finally {
			await api.close();
		}
	}
});

it('연결 단절, 5xx, 비정상 응답, 리디렉션 뒤 POST를 반복하지 않는다', async () => {
	const replies: Reply[] = [
		(_, response) => { response.destroy(); },
		(_, response) => json(response, 500, { state: 'unknown', code: 'recovery-needed', message: '복구가 필요합니다.' }),
		(_, response) => json(response, 200, { state: 'landed' }),
		(_, response) => { response.writeHead(307, { location: '/unexpected' }).end(); },
		(_, response) => {
			response.writeHead(302, { location: '/unexpected', 'content-type': 'application/json' }).end(JSON.stringify({ state: 'landed', head: HEAD }));
		}
	];
	for (const reply of replies) {
		const api = await server((seen, response) => (seen.path === VERSION ? accept : reply)(seen, response));
		try {
			const result = await cli(['land', 'study/charts'], fixture.dir, { HUB_SERVER: api.url });
			expect(result.code).toBe(1);
			expect(result.stderr).toContain('라이브 HEAD와 허브의 쓰기 복구 상태를 확인');
			// 돌려보낸 답은 성공처럼 보이는 본문도 읽지 않는다
			expect(result.stderr).not.toContain('HTTP 30');
			expect(api.calls.map(({ method, path }) => [method, path])).toEqual([['GET', VERSION], ['POST', LAND]]);
		} finally {
			await api.close();
		}
	}
});

/** AbortSignal.timeout이 받은 시한을 적고, 명령을 기다리는 30분만 곧 끝나게 줄인다. */
async function shortDeadline() {
	const hook = join(fixture.dir, 'deadline.mjs');
	await writeFile(hook, `
		const timeout = AbortSignal.timeout.bind(AbortSignal);
		AbortSignal.timeout = (ms) => timeout(ms === 1_800_000 ? 100 : ms);
	`);
	return '--import=' + pathToFileURL(hook).href;
}

it('반영 응답의 30분 시한이 지나면 한 번만 보내고 미확정 상태와 재개 방법을 알린다', async () => {
	const NODE_OPTIONS = await shortDeadline();
	const api = await server((seen, response) => {
		if (seen.path === VERSION) accept(seen, response);
	});
	try {
		const result = await cli(['land', 'study/charts'], fixture.dir, { HUB_SERVER: api.url, NODE_OPTIONS });
		expect(result.code).toBe(1);
		expect(result.stderr).toContain('30분');
		expect(result.stderr).toContain('아직 처리 중');
		expect(result.stderr).toContain('같은 hub land');
		expect(result.stderr).toContain('서버를 다시 시작');
		expect(api.calls.map(({ path }) => path)).toEqual([VERSION, LAND]);
	} finally {
		await api.close();
	}
});

it('검사와 목록·촬영도 30분까지 기다리고, 지나면 서버가 아직 처리 중일 수 있다는 것과 확인할 명령을 알린다', async () => {
	const NODE_OPTIONS = await shortDeadline();
	const trial = join(fixture.dir, 'trial');
	await git(live, 'worktree', 'add', '-b', 'trial', trial);
	const api = await server((seen, response) => {
		if (seen.path === VERSION) accept(seen, response);
	});
	try {
		for (const args of [['check'], ['scenes'], ['themes'], ['shot', 'book']]) {
			api.calls.length = 0;
			const result = await cli(args, trial, { HUB_SERVER: api.url, NODE_OPTIONS });
			expect(result.code).toBe(1);
			expect(result.stderr).toContain('30분');
			expect(result.stderr).toContain('아직 처리 중');
			expect(result.stderr).toContain('hub status');
			expect(api.calls.map(({ method }) => method)).toEqual(['GET', 'POST']);
		}
	} finally {
		await api.close();
	}
});

it('동기화·공유·보관·버리기·요청 답하기도 서버가 답하지 않으면 30분에 끝나고 결과를 확인하지 못했다고 알린다', async () => {
	const NODE_OPTIONS = await shortDeadline();
	const trial = join(fixture.dir, 'waiting');
	await git(live, 'worktree', 'add', '-b', 'waiting', trial);
	const api = await server((seen, response) => {
		if (seen.path === VERSION) accept(seen, response);
	});
	const reply = ['request', 'reply', 'book', randomUUID(), '--status', 'doing'];
	try {
		for (const args of [['sync'], ['shared'], ['share'], ['restore'], ['drop', 'waiting', '--preview'], reply]) {
			api.calls.length = 0;
			const result = await cli(args, trial, { HUB_SERVER: api.url, NODE_OPTIONS });
			expect(result.code).toBe(1);
			expect(result.stderr).toContain('확인하지 못');
			expect(api.calls.map(({ method }) => method)).toEqual(['GET', 'POST']);
		}
	} finally {
		await api.close();
	}
});

it('매체 등록과 레퍼런스 수집도 서버가 답하지 않으면 30분에 끝나고 이어 갈 방법을 알린다', async () => {
	const NODE_OPTIONS = await shortDeadline();
	const trial = join(fixture.dir, 'media');
	await git(live, 'worktree', 'add', '-b', 'media', trial);
	const api = await server((seen, response) => {
		if (seen.path === VERSION) accept(seen, response);
	});
	const env = { HUB_SERVER: api.url, NODE_OPTIONS };
	try {
		const added = await cli(['media', 'add', 'photo.png'], trial, env);
		expect(added.code).toBe(1);
		expect(added.stderr).toMatch(/확인하지 못.*같은 파일로 hub media add/);
		expect(api.calls.map(({ body }) => body)).toMatchObject([null, { action: 'media-begin' }, { action: 'media-cancel' }]);
		api.calls.length = 0;
		const collected = await cli([join(HUB, 'build/ref.js'), 'deck', 'talk.pdf'], trial, env, process.execPath);
		expect(collected.code).toBe(1);
		expect(collected.stderr).toMatch(/확인하지 못.*hub status/);
		expect(api.calls.map(({ body }) => body)).toMatchObject([null, { action: 'snapshot' }]);
	} finally {
		await api.close();
	}
});

it('fetch가 응답 머리말을 기다리는 시한보다 오래 걸려도 명령의 답을 받는다', async () => {
	// 실제 시한은 5분이다. 명령을 보낼 때 그 시한만 0.1초로 줄인다
	const hook = join(fixture.dir, 'headers.mjs');
	await writeFile(hook, `
		const send = globalThis.fetch;
		await send('data:,');
		const at = Symbol.for('undici.globalDispatcher.2');
		const Agent = globalThis[at].constructor;
		globalThis.fetch = (url, options) => {
			if (options?.method === 'POST') globalThis[at] = new Agent({ headersTimeout: 100 });
			return send(url, options);
		};
	`);
	const api = await server((seen, response) => {
		if (seen.path === VERSION) accept(seen, response);
		else setTimeout(() => accept(seen, response), 2_500);
	});
	try {
		const result = await cli(['land', 'study/charts'], fixture.dir, {
			HUB_SERVER: api.url, NODE_OPTIONS: '--import=' + pathToFileURL(hook).href
		});
		expect(result).toEqual({ code: 0, stdout: expect.stringContaining(HEAD), stderr: '' });
	} finally {
		await api.close();
	}
});
