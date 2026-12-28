/** 원격의 주소는 저장소에서 한 번만 읽는다. 오류·명령 인자에 주소나 인증 정보를 싣지 않는다. */
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { devNull } from 'node:os';
import { isAbsolute } from 'node:path';
import { groupEnded } from './git-runner.server.ts';
import { GIT_BUFFER_LIMIT, gitText, markGitFailure, objectPlace } from './git.server.ts';

// 응답 하나를 기다리는 시한과, 파일을 나를 때 느린 회선에 더 주는 시간(1밀리초에 64바이트, 곧 초당 64 KB)이다.
const ANSWER_MS = 60_000;
const BYTES_PER_MS = 64;

/** 커밋이 아닌 객체를 이 저장소 밖의 폴더에 두고 나를 때의 조건이다. bytes는 시한을 정하는 데만 쓴다. */
type Freight = { objects: string; bytes: number; signal?: AbortSignal };

/** Git과 ssh가 영어로 적는 까닭과 거기에 붙이는 이름이다. 위에서부터 처음 맞는 것을 쓴다. */
const causes = [
	['REMOTE_HOST_KEY', /Host key verification failed/],
	['REMOTE_CERTIFICATE', /SSL certificate|server certificate verification failed/],
	// 괄호가 없는 Permission denied는 이 기기의 파일에 쓰지 못한 것이다.
	['REMOTE_LOGIN', /Authentication failed|could not read (?:Username|Password)|error: 40[13]|Permission denied \(/],
	['REMOTE_LOGIN', /Permission to \S+ denied|marked as read only|Too many authentication failures/],
	['REMOTE_MISSING', /Repository not found|repository '.*' not found|does not appear to be a git repository/],
	['REMOTE_UNREACHABLE', /Could not resolve host|Failed to connect|Connection (?:refused|reset|closed|timed out)|Operation timed out|No route to host|Network is unreachable/]
] as const;

/** Git의 글에는 주소와 인증 정보가 섞이므로 정해진 이름만 남긴다. 모르는 까닭이면 종료 코드다. */
function causeOf(code: number | null, stderr: Buffer): string | number | undefined {
	const text = stderr.toString('latin1');
	return causes.find(([, pattern]) => pattern.test(text))?.[0] ?? code ?? undefined;
}

/** 글에 주소를 넣지 않아 그대로 보여도 된다. */
const misconfigured = (message: string) => Object.assign(new Error(message), { code: 'REMOTE_SETTING' });

/** fetch와 push가 다른 곳을 보거나 여러 곳에 쓸 수 있으면 시작하지 않는다. */
export async function openGitRemote(root: string, name: string) {
	if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(name)) throw misconfigured('원격 이름을 확인하세요.');
	const read = (args: string[]) => gitText(root, ['remote', 'get-url', ...args, '--all', name]);
	const url = await read([]).catch(() => null);
	if (!url || /[\r\n]/.test(url) || url !== await read(['--push']).catch(() => null)) {
		throw misconfigured('한 곳을 가리키는 원격이 필요합니다.');
	}
	const local = isAbsolute(url) || url.startsWith('file://');
	if (!local && !/^(?:https:\/\/|ssh:\/\/|[\w.-]+@[\w.-]+:)/.test(url)) throw misconfigured('지원하지 않는 원격입니다.');

	// 이름을 빌려오면 mirror, fetch, pushurl 같은 저장소의 설정이 명시한 ref 밖에도 영향을 줄 수 있다.
	const alias = 'hub-' + randomUUID();
	const env = {
		PATH: process.env.PATH, LC_ALL: 'C', HOME: process.env.HOME, SSH_AUTH_SOCK: process.env.SSH_AUTH_SOCK,
		GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'remote.' + alias + '.url', GIT_CONFIG_VALUE_0: url,
		// pushInsteadOf가 조회와 다른 곳을 고르지 않게 올릴 주소도 고정한다.
		GIT_CONFIG_KEY_1: 'remote.' + alias + '.pushurl', GIT_CONFIG_VALUE_1: url,
		GIT_CONFIG_GLOBAL: local ? devNull : undefined, GIT_CONFIG_NOSYSTEM: local ? '1' : undefined,
		GIT_NO_LAZY_FETCH: '1', GIT_NO_REPLACE_OBJECTS: '1', GIT_TERMINAL_PROMPT: '0',
		GIT_ALLOW_PROTOCOL: local ? 'file' : 'https:ssh', GIT_SSH_COMMAND: 'ssh -o BatchMode=yes'
	};

	/**
	 * 부모의 Git 경로와 추적 설정은 물려받지 않는다. 연결이 끊기거나 응답이 잘렸으면 일부도 쓰지 않는다. Git만 끝내면 그것이 띄운 ssh와
	 * 전송 도우미가 답하지 않는 연결을 쥔 채 남는다. 그래서 한 그룹으로 띄우고, 그만둘 때는 그룹이 모두 끝난 뒤에 알린다.
	 */
	async function run(args: string[], input?: string, freight?: Partial<Freight>): Promise<string> {
		const place = freight?.objects ? await objectPlace(root, freight.objects) : undefined;
		return new Promise((resolve, reject) => {
			const failed = (code?: string | number) =>
				reject(markGitFailure(Object.assign(new Error('Git 원격 응답을 확인하지 못했습니다.'), { code }), args));
			const signal = freight?.signal;
			if (signal?.aborted) return failed('ABORT_ERR');
			// 열 수 있는 파일이 바닥나면 통로 없이 돌아와 다음 차례에 error를 알린다.
			const child: ChildProcess = spawn('git', ['-c', 'core.hooksPath=' + devNull, ...args], {
				cwd: root, env: { ...env, ...place }, detached: true
			});
			let broken = false;
			let stopped = false;
			const settled = () => {
				clearTimeout(timer);
				signal?.removeEventListener('abort', abort);
			};
			const stop = (code: string) => {
				if (stopped || child.pid === undefined) return;
				stopped = true;
				settled();
				void groupEnded(child.pid).then(() => failed(code));
			};
			const abort = () => stop('ABORT_ERR');
			const timer = setTimeout(() => stop('REMOTE_TIMEOUT'), ANSWER_MS + Math.ceil((freight?.bytes ?? 0) / BYTES_PER_MS));
			signal?.addEventListener('abort', abort, { once: true });
			const collect = (stream: ChildProcess['stdout']) => {
				const chunks: Buffer[] = [];
				let size = 0;
				stream?.on('data', (chunk: Buffer) => {
					size += chunk.length;
					if (size > GIT_BUFFER_LIMIT) stop('ERR_CHILD_PROCESS_STDIO_MAXBUFFER');
					else chunks.push(chunk);
				});
				return chunks;
			};
			const stdout = collect(child.stdout);
			const stderr = collect(child.stderr);
			child.on('error', (error) => {
				settled();
				failed('code' in error && typeof error.code === 'string' ? error.code : undefined);
			});
			child.on('close', (code) => {
				if (stopped) return;
				settled();
				if (code !== 0) return failed(causeOf(code, Buffer.concat(stderr)));
				if (broken) return failed();
				try {
					resolve(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(stdout)));
				} catch {
					failed();
				}
			});
			child.stdin?.on('error', () => { broken = true; });
			child.stdin?.end(input);
		});
	}

	const push = ['push', '--porcelain', '--no-follow-tags', '--recurse-submodules=no'];
	// 이름을 다시 풀거나 FETCH_HEAD와 추적 ref에 쓰지 않는다. 추적 ref는 호출자가 별도 트랜잭션으로 갱신한다.
	const fetch = [
		'fetch', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', '--no-prune',
		'--no-auto-maintenance', '--refmap=', '--stdin', alias
	];
	// 그림과 영상은 이미 줄인 바이트다. 서로의 차이를 찾거나 세게 압축하느라 시간을 쓰지 않는다.
	const plain = ['-c', 'core.compression=1', '-c', 'pack.window=0', '-c', 'core.bigFileThreshold=1m'];
	return {
		/** 주소를 드러내지 않고 같은 곳인지 견주는 값이다. 원격의 이름은 그대로 두고 주소만 바꿀 수 있다. */
		place: createHash('sha256').update(url).digest('hex'),
		heads: (signal?: AbortSignal) => run(['ls-remote', '--heads', '--refs', alias], undefined, { signal }),
		// 브랜치가 아닌 ref도 읽는다. 끝부분만 맞는 다른 이름이 섞일 수 있어 호출자가 이름을 다시 확인한다.
		refs: (prefix: string, signal?: AbortSignal) => run(['ls-remote', '--refs', alias, prefix + '*'], undefined, { signal }),
		fetch: (oids: string[]) => run(fetch, oids.join('\n') + '\n'),
		// 받은 객체를 freight.objects에만 둔다. 이 저장소가 가진 커밋을 원격에 알리지 않는다.
		fetchApart: (oids: readonly string[], freight: Freight) =>
			run(['-c', 'fetch.negotiationAlgorithm=noop', ...fetch], oids.join('\n') + '\n', freight),
		// freight.objects에 둔 객체로 새 ref를 만든다. 이미 있는 ref를 다른 객체로 바꾸지 않는다. 하나라도 거절되면 실패다.
		pushApart: (items: readonly { oid: string; ref: string }[], freight: Freight) =>
			run([...plain, ...push, alias, ...items.map(({ oid, ref }) => oid + ':' + ref)], undefined, freight),
		// 본 값 그대로인 ref만 지운다. 하나라도 달라졌으면 아무것도 지우지 않는다.
		deleteAll: (items: readonly { oid: string; ref: string }[]) => run([
			...push, '--atomic', ...items.map(({ oid, ref }) => '--force-with-lease=' + ref + ':' + oid),
			alias, ...items.map(({ ref }) => ':' + ref)
		]),
		// OID와 같은 이름의 로컬 브랜치가 있어도 커밋 식으로 해석한다. 강제 갱신은 허용하지 않는다.
		push: (ref: string, oid: string) => run([...push, alias, oid + '^{commit}:' + ref]),
		delete: (ref: string, expected: string) => run([...push, '--force-with-lease=' + ref + ':' + expected, alias, ':' + ref])
	};
}
