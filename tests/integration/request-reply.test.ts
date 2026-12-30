/** 공개 예제를 복사한 로컬 저장소와 빌드한 명령만 쓴다. 서버가 아닌 시험용 응답은 별도 포트에 둔다. */
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { cp, mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { createServer, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it, onTestFinished, vi } from 'vitest';
import { builderBarrier } from '../helpers/builder-barrier.ts';
import { HUB, tempDir } from '../helpers/build.ts';
import { contentRepo, gitIn, type ContentRepo } from '../helpers/content-repo.ts';
import { startHub } from '../helpers/hub.ts';
import { HUB_COMMAND_VERSION } from '../../src/slices/content-landing/index.server.ts';

const home = await tempDir('ph-reply-home-');
const version = '/api/hub/command-version';
const endpoint = '/api/hub/request';
const id = '14901bed-10d1-45a3-9dfd-1fb2a3827302';
const deck = ['request', 'reply', 'demo'];
const library = ['request', 'reply', '--library'];
const args = [...deck, id, '--revision', 'a'.repeat(64), '--reply', '답'];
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

/** 답 하나를 저장하는 동안 다른 저장 셋이 앞서 끝나기도 한다. 저장마다 허브가 바뀐 판을 빌드하고 모든 장면을 그려 본다. */
function cli(url: string, argv: string[], cwd = repo.root, stdin?: string | Buffer) {
	return new Promise<{ code: number; output: string }>((resolve, reject) => {
		const child = execFile(process.execPath, [join(HUB, 'build/hub.js'), ...argv], {
			cwd, timeout: 120_000, env: { ...process.env, HUB_SERVER: url, GIT_DIR: join(home.dir, 'unrelated') }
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
	let failure: unknown;
	const server = createServer(async (req, res) => {
		const chunks: Buffer[] = [];
		for await (const chunk of req) chunks.push(chunk);
		const call: Call = {
			path: req.url, method: req.method, origin: req.headers.origin,
			version: req.headers['x-hub-command-version'], match: req.headers['if-match'],
			body: chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null
		};
		calls.push(call);
		try {
			await reply(call, res);
		} catch (error) {
			failure = error;
			res.destroy();
		}
	});
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	const address = server.address();
	if (!address || typeof address === 'string') throw new Error('시험 포트를 찾을 수 없습니다.');
	const close = async () => {
		await new Promise<void>((resolve) => server.close(() => resolve()));
		if (failure) throw failure;
	};
	return { url: 'http://127.0.0.1:' + address.port, calls, close };
}

function json(res: ServerResponse, body: unknown, status = 200, etag = tag) {
	res.writeHead(status, { 'content-type': 'application/json', etag });
	res.end(JSON.stringify(body));
}

it('모의 서버에서 판·경로·출처와 읽은 파일의 강한 태그, 작업 사본의 실제 경로를 대조한다', async () => {
	const stub = await intercept(({ path, body }, res) => {
		if (path === version) return json(res, { version: HUB_COMMAND_VERSION });
		if (body?.action === 'read') return json(res, { state: 'read', head, request: old });
		json(res, { state: 'saved', head: 'b'.repeat(40), request: { ...old, status: 'done', reply: '답' } }, 200, tag.replaceAll('a', 'b'));
	});
	try {
		const result = await cli(stub.url, args, join(repo.root, 'decks/demo'));
		expect(result.code, result.output).toBe(0);
		const common = {
			branch: 'main', root: repo.root, deck: 'demo', id,
			repository: createHash('sha256').update(join(repo.root, '.git')).digest('hex')
		};
		const post = { method: 'POST', path: endpoint, origin: stub.url, version: HUB_COMMAND_VERSION };
		expect(stub.calls).toEqual([
			{ method: 'GET', path: version, body: null },
			{ ...post, body: { ...common, action: 'read' } },
			{ ...post, match: tag, body: { ...common, action: 'reply', status: 'done', reply: '답' } }
		]);
	} finally {
		await stub.close();
	}
});

it('모의 서버에서 판이 다르거나 다른 요청·약한 태그가 오면 답을 보내지 않는다', async () => {
	for (const [v, request, etag] of [
		['1', old, tag], [HUB_COMMAND_VERSION, { ...old, id: id.replace('1', '2') }, tag],
		[HUB_COMMAND_VERSION, old, 'W/' + tag], [HUB_COMMAND_VERSION, old, '"abc"']
	] as const) {
		const stub = await intercept(({ path }, res) => {
			if (path === version) return json(res, { version: v });
			json(res, { state: 'read', head, request }, 200, etag);
		});
		try {
			expect((await cli(stub.url, args)).code).toBe(1);
			expect(stub.calls.map((c) => c.path)).toEqual(v === '1' ? [version] : [version, endpoint]);
		} finally {
			await stub.close();
		}
	}
});

it('모의 서버의 412와 불명·누락·다른 답을 구별하고 재전송하지 않는다', async () => {
	for (const status of [412, 503, 200, 0, 'stale'] as const) {
		const stub = await intercept(({ path, body }, res) => {
			if (path === version) return json(res, { version: HUB_COMMAND_VERSION });
			if (body?.action === 'read') return json(res, { state: 'read', head, request: old });
			if (!status) return void res.destroy();
			if (status === 'stale') return json(res, { state: 'saved', head, request: { ...old, status: 'done', reply: '답' } });
			if (status === 200) return json(res, { state: 'saved', head, request: old });
			json(res, { state: status === 412 ? 'rejected' : 'unknown', code: 'changed', message: '확인' }, status);
		});
		try {
			const result = await cli(stub.url, args);
			expect(result.code).toBe(1);
			expect(result.output).toContain(status === 412 ? '다시 읽고' : '재전송하지 말고');
			expect(stub.calls.map((c) => c.body?.action)).toEqual([undefined, 'read', 'reply', ...(status === 412 ? ['read'] : [])]);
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
			[...deck, id, '--status', 'doing', '--replace'], [...args, '--revision', 'a'.repeat(64)],
			[...deck, id, '--revision', 'bad', '--reply', '답'], ['status', '--revision', 'a'.repeat(64)],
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

async function liveHub(history?: string, builder?: string) {
	const live = await contentRepo();
	onTestFinished(live.cleanup);
	if (history) {
		const dir = join(live.root, 'decks/demo/requests');
		await mkdir(dir, { recursive: true });
		await writeFile(join(dir, id + '.json'), JSON.stringify({ ...old, text: history }));
		await live.git('add', 'decks/demo/requests');
		await live.git('commit', '-qm', '이어 온 요청');
	}
	// 통합 잡은 브라우저를 설치하지 않는다. 이 시험에서 고치지 않는 예제 장면의 촬영은 장면 검사 잡이 맡는다.
	await unlink(join(live.root, 'scenes/sample-card/preview.json'));
	await live.git('commit', '-qm', '명령 시험용 예제', '--', 'scenes/sample-card/preview.json');
	// 보관본을 복원할 때 허브는 예제 폴더 대신 해당 기기의 매체 저장소를 검사한다.
	await cp(join(live.root, 'media/objects'), join(live.root, '.git/hub/media/objects'), { recursive: true });
	const hub = await startHub({
		content: live.root,
		nodeArgs: builder ? ['--import', join(HUB, 'tests/helpers/swap-builder.ts'), '--import', join(HUB, 'tests/helpers/observe-take.ts')] : [],
		env: { pnpm_config_offline: 'true', HUB_AUTOSAVE_MS: '120000', ...(builder && { PH_TEST_BUILDER: builder }) }
	});
	onTestFinished(hub.close);
	const create = async (scope: 'deck' | 'library') => {
		const payload = scope === 'deck'
			? { deck: 'demo', target: { segment: 'board-rules', beat: 0.2 }, text: '제목을 줄여 주세요.' }
			: { deck: null, target: { theme: 'night-field' }, text: '간격을 넓혀 주세요.' };
		const response = await fetch(hub.url + '/api/requests', {
			method: 'POST', headers: { origin: hub.url, 'content-type': 'application/json' }, body: JSON.stringify(payload)
		});
		const text = await response.text();
		expect(response.status, text + hub.output()).toBe(201);
		const request = JSON.parse(text);
		const file = (scope === 'deck' ? 'decks/demo' : 'library') + '/requests/' + request.id + '.json';
		const argv = [...(scope === 'deck' ? deck : library), request.id];
		const raw = (cwd = live.root) => readFile(join(cwd, file), 'utf8');
		const versioned = async (cwd = live.root) => [...argv, '--revision', createHash('sha256').update(await raw(cwd)).digest('hex')];
		return { request, file, argv, raw, versioned };
	};
	const command = async (argv: string[], cwd = live.root, stdin?: string) => {
		const result = await cli(hub.url, argv, cwd, stdin);
		expect(result.code, result.output + hub.output()).toBe(0);
		return result.output;
	};
	const commit = async () => (await live.git('rev-parse', 'HEAD')).trim();
	return { ...live, hub, command, create, commit };
}

it('실제 허브를 켜고 덱과 라이브러리에 각각 한 번만 저장한다. 종료하면 두 파일과 커밋이 그대로다', { timeout: 300_000 }, async () => {
	const { hub, command, create, commit, git, root } = await liveHub();
	const pin = await create('deck');
	const theme = await create('library');
	const before = await commit();
	const untouched = await theme.raw();
	const answer = '제목을 한 줄로 줄였습니다.';
	const output = await command([...await pin.versioned(), '--reply', answer], join(root, 'decks/demo'));
	const first = await commit();
	expect(output).toContain('main · ' + pin.file + ' · done · HEAD ' + first);
	expect(await git('rev-parse', 'HEAD^')).toBe(before + '\n');
	expect(await git('diff', '--name-only', before, first)).toBe(pin.file + '\n');
	expect(JSON.parse(await pin.raw())).toEqual({ ...pin.request, status: 'done', reply: answer });
	expect(await theme.raw()).toBe(untouched);
	const multiline = '  제목과 본문 간격을 넓혔습니다.\n두 크기로 확인했습니다.\n';
	await command([...await theme.versioned(), '--status', 'done', '--stdin'], root, multiline);
	const last = await commit();
	expect(await git('rev-parse', 'HEAD^')).toBe(first + '\n');
	expect(await git('diff', '--name-only', first, last)).toBe(theme.file + '\n');
	expect(JSON.parse(await theme.raw())).toEqual({ ...theme.request, status: 'done', reply: multiline });
	await command([...await theme.versioned(), '--stdin'], root, multiline);
	expect(await commit()).toBe(last);
	for (const missing of [args, [...library, pin.request.id, '--reply', '경로 혼동']]) {
		const result = await cli(hub.url, missing, root);
		expect(result.code).toBe(1);
		expect(result.output).toContain('404');
	}
	const other = await cli(hub.url, [...pin.argv, '--reply', '다른 저장소'], repo.root);
	expect(other.code).toBe(1);
	expect(other.output).toContain('403');
	expect(await repo.git('rev-parse', 'HEAD')).toBe(head + '\n');
	const snapshot = [await pin.raw(), await theme.raw()];
	await hub.close();
	for (const { argv } of [pin, theme]) {
		const result = await cli(hub.url, [...argv, '--reply', '서버 종료'], root);
		expect(result.code).toBe(1);
		expect(result.output).toContain('서버를 켜');
	}
	expect([await pin.raw(), await theme.raw()]).toEqual(snapshot);
	expect(await commit()).toBe(last);
	expect(await git('status', '--porcelain')).toBe('');
});

/** 실제 명령과 서버 사이에서만 멈춘다. 서버가 방금 보낸 답을 그대로 넘기거나 저장 직후 연결을 끊는다. */
async function relay(url: string, afterRead: () => Promise<void>, loseReply: boolean | (() => void) = false, beforeRead?: () => Promise<void>) {
	return intercept(async ({ path, body, version, match }, res) => {
		const headers = new Headers({ origin: url, 'content-type': 'application/json' });
		if (typeof version === 'string') headers.set('x-hub-command-version', version);
		if (match) headers.set('if-match', match);
		if (body?.action === 'read') await beforeRead?.();
		const controller = new AbortController();
		res.on('close', () => { if (!res.writableEnded) controller.abort(); });
		const response = await fetch(url + path, body ? { method: 'POST', headers, body: JSON.stringify(body), signal: controller.signal } : {})
			.catch((error: unknown) => { if (!controller.signal.aborted) throw error; });
		if (!response) return;
		const bytes = await response.text();
		if (body?.action === 'read' && response.ok) await afterRead();
		if (body?.action === 'reply' && loseReply && response.ok) {
			if (typeof loseReply === 'function') loseReply();
			return void res.destroy();
		}
		const etag = response.headers.get('etag');
		if (etag) res.setHeader('etag', etag);
		res.writeHead(response.status, { 'content-type': 'application/json' });
		res.end(bytes);
	});
}

it('실제 허브에서 읽은 뒤 다른 명령이 먼저 답하면 거절하고, 저장 직후 응답을 잃어도 재전송하지 않는다', { timeout: 300_000 }, async () => {
	const { hub, create, command, commit, git, root } = await liveHub();
	const pin = await create('deck');
	for (const lose of [false, true]) {
		const before = await commit();
		const proxy = await relay(hub.url, async () => {
			if (!lose && await commit() === before) await command([...await pin.versioned(), '--reply', '먼저 도착']);
		}, lose);
		try {
			const result = await cli(proxy.url, [...await pin.versioned(), ...(lose ? ['--replace'] : []), '--reply', '뒤에 도착'], root);
			expect(result.code, result.output).toBe(1);
			expect(result.output).toContain(lose ? '재전송하지 말고' : '412');
			expect(proxy.calls.map((c) => c.body?.action)).toEqual([undefined, 'read', 'reply', ...(!lose ? ['read'] : [])]);
			if (!lose) expect(result.output).toContain('먼저 도착');
			expect(JSON.parse(await pin.raw()).reply).toBe(lose ? '뒤에 도착' : '먼저 도착');
			expect(await git('rev-parse', 'HEAD^')).toBe(before + '\n');
		} finally {
			await proxy.close();
		}
	}
});

it('실제 허브에서 명령을 부른 뒤 다른 저장이 끝나 커밋이 달라져도 요청 파일이 그대로면 답한다', { timeout: 300_000 }, async () => {
	const { hub, create, command, commit, git, root } = await liveHub();
	const pin = await create('deck');
	const other = await create('library');
	const before = await commit();
	const count = async () => Number((await git('rev-list', '--count', before + '..HEAD')).trim());
	// 명령이 작업 사본을 확인한 뒤와 요청을 읽은 뒤에 한 번씩, 화면이나 다른 에이전트의 저장이 먼저 끝난다.
	const between = async (status: string) => {
		const at = await commit();
		await command([...await other.versioned(), '--status', status]);
		expect(await commit()).not.toBe(at);
	};
	const answer = '저장을 기다렸다가 답합니다.';
	for (const commits of [3, 5]) {
		const proxy = await relay(hub.url, () => between('open'), false, () => between('doing'));
		try {
			// 두 번째는 같은 답이다. 새 커밋을 만들지 않고, 그 사이 달라진 HEAD를 저장 실패로 보지 않는다.
			const result = await cli(proxy.url, [...await pin.versioned(), '--reply', answer], root);
			expect(result.code, result.output + hub.output()).toBe(0);
			expect(result.output).toContain('HEAD ' + await commit());
			expect(proxy.calls.map((c) => c.body?.action)).toEqual([undefined, 'read', 'reply']);
		} finally {
			await proxy.close();
		}
		expect(JSON.parse(await pin.raw())).toEqual({ ...pin.request, status: 'done', reply: answer });
		expect(await count()).toBe(commits);
	}
	expect(JSON.parse(await other.raw())).toEqual({ ...other.request, status: 'open' });
	expect(await git('status', '--porcelain')).toBe('');
});

it('실제 파일 편집용 실험에서만 상태를 바꾸고, 읽은 뒤 보관된 실험의 답이 라이브로 가지 않는다', { timeout: 300_000 }, async () => {
	const { hub, root, create, command, commit, git } = await liveHub();
	const theme = await create('library');
	const before = await commit();
	const original = await theme.raw();
	const name = 'theme-reply';
	const taken = await command(['try', name]);
	const work = join(root + '.workspaces', name);
	expect(taken).toContain(work);
	await command([...await theme.versioned(work), '--reply', '실험에만 저장'], work);
	expect(JSON.parse(await theme.raw(work)).reply).toBe('실험에만 저장');
	for (const status of ['open', 'doing']) {
		await command([...await theme.versioned(work), ...(status === 'open' ? ['--replace'] : []), '--status', status], work);
		expect(JSON.parse(await theme.raw(work))).toEqual({ ...theme.request, status });
	}
	const saved = await gitIn(work)('rev-parse', 'HEAD');
	const savedFile = await theme.raw(work);
	const proxy = await relay(hub.url, async () => {
		const preview = await command(['drop', name, '--preview']);
		const token = /--confirm ([0-9a-f]{64})/.exec(preview)?.[1];
		if (!token) throw new Error(preview);
		await command(['drop', name, '--confirm', token]);
	});
	try {
		const result = await cli(proxy.url, [...await theme.versioned(work), '--reply', '보관된 실험'], work);
		expect(result.code).toBe(1);
		expect(result.output).toContain('거절');
		expect(proxy.calls.map((c) => c.body?.action)).toEqual([undefined, 'read', 'reply']);
		const ref = (await git('for-each-ref', '--format=%(refname)', 'refs/hub/trash/')).trim();
		const archive = (await git('rev-parse', ref)).trim();
		expect(await git('rev-parse', archive + '^')).toBe(saved);
		expect(await git('show', archive + ':' + theme.file)).toBe(savedFile);

		// 복원 직후 같은 경로의 사본은 아직 허브가 맡는다. 파일 편집자로 다시 인수하기 전에는 쓸 수 없다.
		await command(['restore', ref, archive]);
		const denied = await cli(hub.url, [...theme.argv, '--reply', '인수 전'], work);
		expect(denied.code).toBe(1);
		expect(denied.output).toContain('403');
		expect(await theme.raw(work)).toBe(savedFile);
		expect((await gitIn(work)('rev-parse', 'HEAD')).trim()).toBe(archive);
		expect(await commit()).toBe(before);
		expect(await theme.raw()).toBe(original);
	} finally {
		await proxy.close();
	}
});

it('받은 뒤 다른 답과 추가 글이 오면 앞 판이나 판 없는 답으로 덮거나 완료하지 않는다', { timeout: 300_000 }, async () => {
	const { hub, root, create, command, commit } = await liveHub();
	const pin = await create('deck');
	const path = hub.url + '/api/requests/decks/demo/' + pin.request.id;
	const change = async (body: object) => {
		const response = await fetch(path, {
			method: 'PUT', headers: { origin: hub.url, 'content-type': 'application/json', 'if-match': '"' + await revision() + '"' },
			body: JSON.stringify(body)
		});
		expect(response.status, await response.text()).toBe(200);
	};
	const revision = async () => createHash('sha256').update(await pin.raw()).digest('hex');
	const taken = await command([...pin.argv, '--status', 'doing']);
	const first = await revision();
	expect(taken).toContain('--revision ' + first);
	const refuse = async (status: string, latest: string, ...options: string[]) => {
		const before = await commit();
		const result = await cli(hub.url, [...pin.argv, ...options], root);
		expect(result.code).toBe(1);
		expect(result.output).toContain(status);
		expect(result.output).toContain(latest);
		expect(result.output).toContain('--revision ' + await revision());
		expect(await commit()).toBe(before);
	};
	await change({ status: 'done', reply: '다른 사람이 쓴 답' });
	const done = await revision();
	await refuse('done', '다른 사람이 쓴 답', '--revision', first, '--reply', '앞 답');
	await refuse('done', '다른 사람이 쓴 답', '--revision', first, '--replace', '--reply', '앞 답');
	await refuse('done', '--replace', '--revision', done, '--reply', '바꿀 답');
	await refuse('done', '--replace', '--revision', done, '--status', 'open');
	await command([...pin.argv, '--revision', done, '--replace', '--reply', '확인하고 바꾼 답']);
	await change({ status: 'open', more: '글자도 키워 주세요.' });
	await refuse('open', '글자도 키워 주세요.', '--revision', first, '--reply', '앞 답');
	await refuse('open', '글자도 키워 주세요.', '--reply', '옛 명령');
	expect(JSON.parse(await pin.raw())).toMatchObject({ status: 'open', text: expect.stringContaining('확인하고 바꾼 답') });
	const shown = JSON.parse(await command(['request', 'show', pin.request.id, '--json']));
	expect(shown.revision).toBe(await revision());
	await command([...pin.argv, '--revision', shown.revision, '--reply', '글자도 키웠습니다.']);
});

it('256 KiB를 넘는 대화와 다음 요청을 두 명령이 하나씩 받고 긴 글도 끝까지 읽어 답한다', { timeout: 300_000 }, async () => {
	const text = '첫 부탁' + ('\n\n[이전 답]\n' + '답'.repeat(16_000) + '\n\n[더 필요한 점]\n' + '글'.repeat(16_000)).repeat(3) + '마지막 부탁';
	const { create, hub, root, command } = await liveHub(text);
	const pin = await create('deck');
	const both = await Promise.all([1, 2].map(() => cli(hub.url, ['request', 'wait', '--deck', 'demo', '--json', '--take', '--timeout', '1'], root)));
	const requests = both.map(({ code, output }) => {
		expect(code, output.slice(-300)).toBe(0);
		const { request } = JSON.parse(output.split('\n')[0]);
		expect(output).toContain('받기 전');
		return request;
	});
	expect(requests.map((item) => item.id).sort()).toEqual([id, pin.request.id].sort());
	const long = requests.find((item) => item.id === id);
	expect(long.text === text).toBe(true);
	const raw = () => readFile(join(root, long.file), 'utf8');
	expect(long.revision).toBe(createHash('sha256').update(await raw()).digest('hex'));
	await command([...deck, id, '--revision', long.revision, '--reply', '끝까지 확인했습니다.']);
	expect(JSON.parse(await raw())).toEqual({ ...old, text, status: 'done', reply: '끝까지 확인했습니다.' });
});

it('받기가 저장된 직후 명령이 끊겨도 미리 적은 번호로 진행 중인 요청을 찾는다', { timeout: 300_000 }, async () => {
	const { create, hub, root, command } = await liveHub();
	const pin = await create('deck');
	const proxy = await relay(hub.url, async () => {}, () => child.kill('SIGTERM'));
	onTestFinished(proxy.close);
	const child = spawn(process.execPath, [join(HUB, 'build/hub.js'), 'request', 'wait', '--take', '--json', '--timeout', '1'], {
		cwd: root, env: { ...process.env, HUB_SERVER: proxy.url }, timeout: 90_000
	});
	let hint = '';
	child.stderr.setEncoding('utf8').on('data', (chunk) => { hint += chunk; });
	expect(await once(child, 'close')).toEqual([null, 'SIGTERM']);
	expect(hint).toContain('hub request show ' + pin.request.id + ' --deck demo');
	const current = JSON.parse(await command(['request', 'show', pin.request.id, '--deck', 'demo', '--json']));
	expect(current).toMatchObject({ status: 'doing', id: pin.request.id, text: pin.request.text });
	const again = await cli(hub.url, [...pin.argv, '--status', 'doing'], root);
	expect(again.code).toBe(1);
	expect(again.output).toContain('이미 진행 중');
	await command([...pin.argv, '--revision', current.revision, '--reply', '이어서 고쳤습니다.']);
});

it('다른 저장을 기다리다 끊긴 받기는 저장하지 않고 같은 번호로 다시 받는다', { timeout: 300_000 }, async () => {
	const barrier = await builderBarrier();
	onTestFinished(barrier.cleanup);
	const { create, hub, root, command } = await liveHub('첫 요청', barrier.builderJs);
	expect((await fetch(hub.url + '/decks.json')).status).toBe(200);
	const next = (await barrier.starts()) + 1;
	await barrier.hold();
	let saving: Promise<unknown> | undefined;
	const proxy = await relay(hub.url, async () => {
		// 받기가 읽은 뒤 쓰기를 보내기 전에 다른 요청의 첫 저장이 차례를 차지한다.
		saving = create('library');
		await barrier.started(next);
	});
	onTestFinished(proxy.close);
	const child = spawn(process.execPath, [join(HUB, 'build/hub.js'), 'request', 'wait', '--deck', 'demo', '--take'], {
		cwd: root, env: { ...process.env, HUB_SERVER: proxy.url }, timeout: 90_000
	});
	let hint = '';
	child.stderr.setEncoding('utf8').on('data', (chunk) => { hint += chunk; });
	try {
		await expect.poll(hub.output, { timeout: 60_000 }).toContain('받기 도착');
		child.kill('SIGTERM');
		expect(await once(child, 'close')).toEqual([null, 'SIGTERM']);
		await expect.poll(hub.output, { timeout: 10_000 }).toContain('받기 연결 종료');
		expect(hint).toContain('hub request show ' + id + ' --deck demo');
		const shown = await command(['request', 'show', id, '--deck', 'demo', '--json']);
		expect(JSON.parse(shown).status).toBe('open');
	} finally {
		child.kill();
		await barrier.open();
	}
	await saving;
	const taken = await command([...deck, id, '--status', 'doing']);
	expect(taken).toContain('받은 요청');
	expect(JSON.parse(await command(['request', 'show', id, '--deck', 'demo', '--json'])).status).toBe('doing');
});

it('실험에서 요청 작업 파일의 판이 커밋과 다르면 hub save 후 다시 읽도록 안내한다', { timeout: 300_000 }, async () => {
	const { create, hub, root, command } = await liveHub();
	const pin = await create('deck');
	await command(['try', 'dirty-request']);
	const work = join(root + '.workspaces', 'dirty-request');
	await writeFile(join(work, pin.file), JSON.stringify({ ...pin.request, text: '추가 글' }));
	const show = () => command(['request', 'show', pin.request.id, '--deck', 'demo', '--json'], work).then(JSON.parse);
	const first = await show();
	const args = [...pin.argv, '--revision', first.revision, '--reply', '답'];
	const rejected = await cli(hub.url, args, work);
	expect(rejected.code).toBe(1);
	expect(rejected.output).toContain('412');
	expect((await show()).revision).toBe(first.revision);
	expect(rejected.output).toContain('hub save');
	await command(['save'], work);
	await command([...pin.argv, '--revision', (await show()).revision, '--reply', '답'], work);
	expect(JSON.parse(await pin.raw(work))).toMatchObject({ text: '추가 글', reply: '답' });
});
