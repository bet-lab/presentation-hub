/** 빌드한 명령을 실제 작업 사본에서 돌린다. 허브의 답만 정해 두어 소유와 충돌, 뒤늦은 커밋을 바로 만든다. */
import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer, type ServerResponse } from 'node:http';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { onTestFinished } from 'vitest';
import { HUB_COMMAND_VERSION } from '../../src/slices/content-landing/index.server.ts';
import { HUB, tempDir } from './build.ts';
import { gitIn } from './content-repo.ts';

const run = promisify(execFile);

/** 때를 적는 글이 기기의 시간대를 타지 않게 정해 둔다. */
export async function runHub(args: string[], cwd: string, server?: string) {
	const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_') && name !== 'HUB_SERVER'));
	try {
		const result = await run(join(HUB, 'build/hub.js'), args, {
			cwd, env: { ...env, TZ: 'Asia/Seoul', ...(server && { HUB_SERVER: server }) }, timeout: 60_000
		});
		return { ...result, code: 0 };
	} catch (cause) {
		if (!(cause instanceof Error && 'code' in cause && 'stdout' in cause && 'stderr' in cause)) throw cause;
		return { code: cause.code, stdout: String(cause.stdout), stderr: String(cause.stderr) };
	}
}

export async function put(root: string, files: Record<string, string | Uint8Array>) {
	for (const [name, content] of Object.entries(files)) {
		await mkdir(dirname(join(root, name)), { recursive: true });
		await writeFile(join(root, name), content);
	}
}

/** 폴더의 파일을 모두 정한 초에 커밋하고 그 이름을 준다. */
export async function commitAt(root: string, title: string, second: number) {
	const { PATH, HOME } = process.env;
	await gitIn(root)('add', '-A');
	await run('git', ['-c', 'user.name=hub-test', '-c', 'user.email=hub-test@example.invalid', '-c', 'core.hooksPath=/dev/null', '-C', root,
		'commit', '-qm', title], { env: { PATH, HOME, GIT_CONFIG_NOSYSTEM: '1', GIT_COMMITTER_DATE: new Date(Date.UTC(2026, 0, 1) + second * 1000).toISOString() } });
	return (await gitIn(root)('rev-parse', 'HEAD')).trim();
}

const metas = [{
	id: 'map', version: 1, name: '지도', kind: 'slide', fields: { label: { kind: 'text', label: '지명', description: null } },
	anchors: [], beats: [0.5], beatDur: 500, continuable: false, variantOf: null
}];

/** 라이브와 실험 하나, 그 실험을 맡은 것처럼 답하는 서버다. */
export async function deckCommands(files: Record<string, string | Uint8Array>) {
	const { dir, cleanup } = await tempDir('ph-deck-command-');
	const live = join(dir, 'content');
	const root = join(live + '.workspaces', 'paper');
	await put(live, files);
	const git = gitIn(live);
	await git('init', '-q', '-b', 'main');
	const first = await commitAt(live, 'seed', 0);
	await git('worktree', 'add', '-q', '-b', 'paper', root);
	const trial = gitIn(root);
	const head = async () => (await trial('rev-parse', 'HEAD')).trim();
	const calls: string[] = [];
	const answer: {
		ready: object; scenes: object;
		/** 장면을 묻는 요청에 답하기 바로 앞이다. */
		before: (() => Promise<unknown>) | null;
	} = { ready: {}, scenes: {}, before: null };
	const json = (response: ServerResponse, body: unknown, status = 200) => {
		response.writeHead(status, { 'content-type': 'application/json' });
		response.end(JSON.stringify(body));
	};
	const server = createServer(async (request, response) => {
		const chunks: Buffer[] = [];
		for await (const chunk of request) chunks.push(Buffer.from(chunk));
		if (request.url === '/api/hub/command-version') return json(response, { version: HUB_COMMAND_VERSION });
		const { action, checkout } = JSON.parse(Buffer.concat(chunks).toString());
		calls.push(action);
		if (action === 'scenes') await answer.before?.();
		const commit = await head();
		if (checkout.commit !== commit) {
			return json(response, { state: 'rejected', code: 'conflict', message: '작업 사본의 커밋이 달라졌습니다. hub status로 다시 확인하세요.' }, 409);
		}
		json(response, action === 'scenes' ? { state: 'scenes', commit, scenes: metas, ...answer.scenes } : {
			state: 'ready', branch: 'paper', commit, root, owner: 'files', dirty: false, errors: [], active: false, unresolved: [],
			mediaPending: false, cleanupHeld: [], ...answer.ready
		});
	});
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	const address = server.address();
	if (!address || typeof address === 'string') throw new Error('포트를 확인할 수 없습니다.');
	const origin = 'http://127.0.0.1:' + address.port;
	onTestFinished(async () => {
		await new Promise<void>((resolve) => server.close(() => resolve()));
		await cleanup();
	});
	return { live, root, first, git, trial, head, calls, answer, origin, hub: (...args: string[]) => runHub(args, root, origin) };
}
