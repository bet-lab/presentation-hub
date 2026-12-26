/** 로컬 저장소에서 Git 명령을 실행한다. 셸이나 부모의 저장소·인덱스·치환 객체 설정을 거치지 않는다. */
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { unlink } from 'node:fs/promises';
import { devNull } from 'node:os';
import { join } from 'node:path';

/** 파일명·내용은 인자 문자열에 이어 붙이지 않고 표준 입력으로도 줄 수 있다. objects는 새 객체를 저장소 대신 놓을 폴더다. */
type GitOptions = { input?: Uint8Array | string; index?: string; objects?: string };

/** execFile로 온전히 읽어 올 수 있는 Git 출력 한 건의 한도다. */
export const GIT_BUFFER_LIMIT = 64 * 1024 * 1024;

/** 작업자의 개인 설정과 인증 수단을 빌리지 않는다. 원격 통신용 명령에는 이 환경을 쓰지 않는다. */
function localEnvironment(index?: string, place?: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
	return {
		...place,
		PATH: process.env.PATH,
		LC_ALL: 'C',
		GIT_CONFIG_GLOBAL: devNull,
		GIT_CONFIG_NOSYSTEM: '1',
		GIT_TERMINAL_PROMPT: '0',
		GIT_ALLOW_PROTOCOL: '',
		GIT_NO_LAZY_FETCH: '1',
		GIT_NO_REPLACE_OBJECTS: '1',
		GIT_LITERAL_PATHSPECS: '1',
		GIT_OPTIONAL_LOCKS: '0',
		GIT_AUTHOR_NAME: 'Presentation Hub',
		GIT_AUTHOR_EMAIL: 'hub@localhost',
		GIT_COMMITTER_NAME: 'Presentation Hub',
		GIT_COMMITTER_EMAIL: 'hub@localhost',
		GIT_INDEX_FILE: index
	};
}

const failures = new WeakMap<Error, string>();

/** 이 모듈이 던진 실패면 그 하위 명령의 이름이다. 경로와 내용이 든 인자는 따로 남기지 않는다. */
export function failedGitCommand(cause: unknown): string | null {
	return cause instanceof Error ? failures.get(cause) ?? null : null;
}

/** 실패에 그 하위 명령의 이름을 붙인다. */
export function markGitFailure<E extends Error>(error: E, args: readonly string[]): E {
	failures.set(error, subcommand(args));
	return error;
}

/** 앞에 붙은 전역 옵션과 `-c`의 값은 건너뛴다. */
function subcommand(args: readonly string[]): string {
	const name = args.find((arg, i) => !arg.startsWith('-') && args[i - 1] !== '-c');
	return name && /^[a-z][a-z-]*$/.test(name) ? name : 'command';
}

const plain = [
	'-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false', '-c', 'core.splitIndex=false',
	'-c', 'core.sparseCheckout=false', '-c', 'core.ignoreCase=false'
];

/** 새 객체는 folder에만 놓고 저장소가 이미 가진 객체는 그대로 읽는 환경이다. folder는 호출자가 만들고 지운다. */
export async function objectPlace(root: string, folder: string): Promise<NodeJS.ProcessEnv> {
	return {
		GIT_OBJECT_DIRECTORY: folder,
		GIT_ALTERNATE_OBJECT_DIRECTORIES: await gitText(root, ['rev-parse', '--path-format=absolute', '--git-path', 'objects'])
	};
}

/** 이진 출력과 NUL 구분 목록을 그대로 받는다. 실패·잘림·시간 초과 시 일부만 반환하지 않는다. */
export async function gitBytes(root: string, args: readonly string[], options: GitOptions = {}): Promise<Buffer> {
	const env = localEnvironment(options.index, options.objects ? await objectPlace(root, options.objects) : undefined);
	return new Promise((resolve, refuse) => {
		const reject = (error: Error) => refuse(markGitFailure(error, args));
		let inputFailure: Error | undefined;
		const child = execFile('git', [...plain, ...args], {
			cwd: root, env, encoding: 'buffer',
			timeout: 30_000, maxBuffer: GIT_BUFFER_LIMIT
		}, (error, stdout, stderr) => {
			if (error) reject(error);
			else if (inputFailure) reject(inputFailure);
			// 일부 경로를 읽지 못한 ls-files도 성공으로 끝날 수 있다.
			else if (args[0] === 'ls-files' && stderr.length) reject(new Error('Git 파일 목록을 확인할 수 없습니다.'));
			else resolve(stdout);
		});
		// 자식이 끝나기 전에 임시 인덱스의 소유권을 놓지 않는다.
		child.stdin?.on('error', (error) => { inputFailure = error; });
		// 길이가 0인 입력도 쓰면 먼저 끝난 자식 때문에 EPIPE가 난다.
		child.stdin?.end(options.input?.length ? options.input : undefined);
	});
}

/** 출력 한도보다 클 수 있는 객체를 조각으로 읽는다. 끝까지 읽어야 성공했는지 알 수 있고, 그 전에 그만두면 Git도 멈춘다. */
export async function* gitStream(root: string, args: readonly string[], objects: string): AsyncGenerator<Uint8Array> {
	const env = localEnvironment(undefined, await objectPlace(root, objects));
	const child = spawn('git', [...plain, ...args], { cwd: root, env, stdio: ['ignore', 'pipe', 'ignore'] });
	const closed = once(child, 'close');
	// 읽는 도중 그만두면 아무도 기다리지 않는다. 그때의 실패로 서버를 멈추지 않는다.
	closed.catch(() => {});
	try {
		for await (const chunk of child.stdout) yield chunk;
		const [code] = await closed;
		if (code !== 0) throw new Error('Git 객체를 읽지 못했습니다.');
	} finally {
		child.kill();
	}
}

/** Git이 끝에 붙인 개행 하나만 뗀다. 파일 이름의 공백은 의미가 있다. */
export async function gitText(root: string, args: readonly string[], options?: GitOptions): Promise<string> {
	const bytes = await gitBytes(root, args, options);
	return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes).replace(/\n$/, '');
}

/** 실제 인덱스를 읽거나 고치지 않는다. 이 호출이 소유한 파일만 치운다. */
export async function withTemporaryIndex<T>(gitDir: string, run: (index: string) => Promise<T>): Promise<T> {
	const index = join(gitDir, 'hub-index-' + randomUUID());
	try {
		return await run(index);
	} finally {
		await unlink(index).catch((error: unknown) => {
			if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
		});
	}
}

/** 대상 브랜치가 기대한 앞 커밋을 가리킬 때만 옮긴다. 바뀐 심볼릭 ref를 따라가지 않는다. */
export async function moveBranch(root: string, ref: string, before: string, after: string): Promise<void> {
	await gitBytes(root, ['update-ref', '--no-deref', ref, after, before]);
}
