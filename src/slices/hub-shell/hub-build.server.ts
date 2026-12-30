import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readHubBuild, readRelease, type HubBuildJson } from './hub-build.wire.ts';

declare const __HUB_BUILD__: unknown;
const UNKNOWN: HubBuildJson = { revision: null, edited: false, committedAt: null, release: null };

const RELEASE = 'release.json';

/** 바깥에서 물려받은 GIT_DIR 같은 값이 다른 저장소를 읽게 하지 않는다 */
const gitEnv = (): NodeJS.ProcessEnv => ({
	...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))), GIT_OPTIONAL_LOCKS: '0'
});

/** 빌드 설정이 한 번 부른다. 폴더가 저장소의 뿌리가 아니면 위쪽의 남의 저장소를 읽지 않고 모른다고 답한다. */
export function buildFrom(root: string): HubBuildJson {
	const file = join(root, RELEASE);
	const declared = existsSync(file) ? readRelease(JSON.parse(readFileSync(file, 'utf8'))) : null;
	const git = (...args: string[]): string | null => {
		try {
			return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: gitEnv() }).trim();
		} catch {
			return null;
		}
	};
	if (git('rev-parse', '--show-prefix') !== '') return UNKNOWN;
	const [revision, committedAt] = git('log', '-1', '--format=%H %cI')?.split(' ') ?? [];
	// 릴리스는 파일을 바꾼 커밋(PR 이면 그 머지)뿐이다. 그 뒤의 커밋에도 파일은 남아 있다
	const releasing = !!declared && !!git('diff', '--name-only', 'HEAD^1', 'HEAD', '--', RELEASE);
	return readHubBuild({ revision, committedAt, edited: git('status', '--porcelain') !== '', release: releasing ? declared : null }) ?? UNKNOWN;
}

/** 지금 도는 서버의 판. 탭이 제 판과 견주고, 기기마다 무엇이 도는지 확인할 때도 읽는다. */
export const hubBuild = () => Response.json(
	typeof __HUB_BUILD__ === 'undefined' ? UNKNOWN : __HUB_BUILD__, { headers: { 'cache-control': 'no-store' } }
);
