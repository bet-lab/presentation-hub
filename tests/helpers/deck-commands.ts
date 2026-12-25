/** 빌드한 명령을 실제 작업 사본에서 돌린다. 허브의 답만 정해 두어 소유와 충돌, 뒤늦은 커밋을 바로 만든다. */
import { execFile } from 'node:child_process';
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { createServer, type ServerResponse } from 'node:http';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { onTestFinished, vi } from 'vitest';
import { inWriteQueue } from '../../src/platform/write-queue.server.ts';
import { createExperimentOwner, HUB_COMMAND_VERSION, prepareWriter } from '../../src/slices/content-landing/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { HUB, tempDir } from './build.ts';
import { gitIn } from './content-repo.ts';

const run = promisify(execFile);

const commandEnv = () =>
	Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_') && name !== 'HUB_SERVER'));

async function ran(file: string, args: string[], cwd: string, env: NodeJS.ProcessEnv) {
	try {
		const result = await run(file, args, { cwd, env, timeout: 60_000 });
		return { ...result, code: 0 };
	} catch (cause) {
		if (!(cause instanceof Error && 'code' in cause && 'stdout' in cause && 'stderr' in cause)) throw cause;
		return { code: cause.code, stdout: String(cause.stdout), stderr: String(cause.stderr) };
	}
}

/** 때를 적는 글이 기기의 시간대를 타지 않게 정해 둔다. */
export function runHub(args: string[], cwd: string, server?: string) {
	return ran(join(HUB, 'build/hub.js'), args, cwd, { ...commandEnv(), TZ: 'Asia/Seoul', ...(server && { HUB_SERVER: server }) });
}

/** 명령이 첫 덱 파일을 놓자마자 file의 내용을 text로 바꾸게 한다. 끝에 되돌리는 함수를 준다. */
export function afterDeckWrite(file: string, text: string) {
	vi.stubEnv('NODE_OPTIONS', '--import ' + fileURLToPath(new URL('./after-deck-write.ts', import.meta.url)));
	vi.stubEnv('PH_AFTER_WRITE_FILE', file);
	vi.stubEnv('PH_AFTER_WRITE_TEXT', text);
	return () => { vi.stubEnv('NODE_OPTIONS', ''); };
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

/** 라이브와 실험 하나, 그 실험을 맡은 것처럼 답하는 서버다. 실험과 소유 등록은 허브의 함수로 만든다. */
export async function deckCommands(files: Record<string, string | Uint8Array>) {
	const { dir, cleanup } = await tempDir('ph-deck-command-');
	const live = join(dir, 'content');
	const root = join(live + '.workspaces', 'paper');
	await put(live, files);
	const git = gitIn(live);
	await git('init', '-q', '-b', 'main');
	const first = await commitAt(live, 'seed', 0);
	// 기기의 Git 설정에 훅 폴더가 있으면 허브가 실험에 쓰지 않는다.
	vi.stubEnv('HOME', dir);
	vi.stubEnv('XDG_CONFIG_HOME', dir);
	onTestFinished(() => { vi.unstubAllEnvs(); });
	const writer = await inWriteQueue(() => prepareWriter({ contentRoot: live, hubRoot: HUB }, { readCheckout }));
	if ('message' in writer) throw new Error(writer.message);
	const experiments = createExperimentOwner(HUB, { readCheckout, prepare: async () => true, resolving: async () => false });
	/** 허브의 인수와 같은 길로 소유 등록을 바꾼다. */
	const take = async (owner: 'files' | 'hub') => {
		const tree = await inWriteQueue(() => experiments.take(writer, 'paper', owner));
		if ('message' in tree) throw new Error(tree.message);
	};
	await take('files');
	// 실험을 열 때 더한 설정 커밋을 라이브도 갖게 해 둘을 같은 자리에서 시작한다.
	await git('merge', '-q', '--ff-only', 'paper');
	const trial = gitIn(root);
	const head = async () => (await trial('rev-parse', 'HEAD')).trim();
	const calls: string[] = [];
	const answer: {
		ready: object; scenes: object;
		/** 장면을 묻는 요청의 커밋을 대조하기 앞과, 답을 보내기 바로 앞이다. */
		before: (() => Promise<unknown>) | null;
		after: (() => Promise<unknown>) | null;
	} = { ready: {}, scenes: {}, before: null, after: null };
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
		if (action === 'scenes') await answer.after?.();
		json(response, action === 'scenes' ? { state: 'scenes', commit, scenes: metas, failedPins: [], samePins: [], ...answer.scenes } : {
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
	const registry = join(live, '.git/presentation-hub-experiments/paper');
	/** 명령이 알려 준 글을 셸에 그대로 넣어 돌린다. */
	const shell = async (command: string) => {
		const bin = join(dir, 'bin');
		await mkdir(bin, { recursive: true });
		await symlink(join(HUB, 'build/hub.js'), join(bin, 'hub'));
		return ran('sh', ['-c', command], root, { ...commandEnv(), PATH: bin + delimiter + process.env.PATH });
	};
	return {
		live, root, first, git, trial, head, calls, answer, origin, take, registry, shell, hub: (...args: string[]) => runHub(args, root, origin)
	};
}
