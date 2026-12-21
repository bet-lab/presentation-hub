/** 원격의 주소는 저장소에서 한 번만 읽는다. 오류·명령 인자에 주소나 인증 정보를 싣지 않는다. */
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { devNull } from 'node:os';
import { isAbsolute } from 'node:path';
import { GIT_BUFFER_LIMIT, gitText } from './git.server.ts';

/** fetch와 push가 다른 곳을 보거나 여러 곳에 쓸 수 있으면 시작하지 않는다. */
export async function openGitRemote(root: string, name: string) {
	if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(name)) throw new Error('원격 이름을 확인하세요.');
	const read = (args: string[]) => gitText(root, ['remote', 'get-url', ...args, '--all', name]);
	const url = await read([]).catch(() => null);
	if (!url || /[\r\n]/.test(url) || url !== await read(['--push']).catch(() => null)) {
		throw new Error('한 곳을 가리키는 원격이 필요합니다.');
	}
	const local = isAbsolute(url) || url.startsWith('file://');
	if (!local && !/^(?:https:\/\/|ssh:\/\/|[\w.-]+@[\w.-]+:)/.test(url)) throw new Error('지원하지 않는 원격입니다.');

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

	/** 부모의 Git 경로와 추적 설정은 물려받지 않는다. 연결이 끊기거나 응답이 잘렸으면 일부도 쓰지 않는다. */
	function run(args: string[], input?: string): Promise<string> {
		return new Promise((resolve, reject) => {
			const failed = () => reject(new Error('Git 원격 응답을 확인하지 못했습니다.'));
			const child = execFile('git', ['-c', 'core.hooksPath=' + devNull, ...args], {
				cwd: root, env, encoding: 'buffer', timeout: 60_000, maxBuffer: GIT_BUFFER_LIMIT
			}, (error, stdout) => {
				if (error || broken) return failed();
				try {
					resolve(new TextDecoder('utf-8', { fatal: true }).decode(stdout));
				} catch {
					failed();
				}
			});
			let broken = false;
			child.stdin?.on('error', () => { broken = true; });
			child.stdin?.end(input);
		});
	}

	const push = ['push', '--porcelain', '--no-follow-tags', '--recurse-submodules=no'];
	return {
		heads: () => run(['ls-remote', '--heads', '--refs', alias]),
		// 이름을 다시 풀거나 FETCH_HEAD와 추적 ref에 쓰지 않는다. 추적 ref는 호출자가 별도 트랜잭션으로 갱신한다.
		fetch: (oids: string[]) => run([
			'fetch', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', '--no-prune',
			'--no-auto-maintenance', '--refmap=', '--stdin', alias
		], oids.join('\n') + '\n'),
		// OID와 같은 이름의 로컬 브랜치가 있어도 커밋 식으로 해석한다. 강제 갱신은 허용하지 않는다.
		push: (ref: string, oid: string) => run([...push, alias, oid + '^{commit}:' + ref]),
		delete: (ref: string, expected: string) => run([...push, '--force-with-lease=' + ref + ':' + expected, alias, ':' + ref])
	};
}
