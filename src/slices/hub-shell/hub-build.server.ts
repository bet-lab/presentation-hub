import { execFileSync } from 'node:child_process';
import { readHubBuild, type HubBuildJson } from './hub-build.wire.ts';

declare const __HUB_BUILD__: unknown;
const UNKNOWN: HubBuildJson = { revision: null, edited: false, committedAt: null, release: null };

/** 빌드 설정이 한 번 부른다. 폴더가 저장소의 뿌리가 아니면 위쪽의 남의 저장소를 읽지 않고 모른다고 답한다. */
export function buildFrom(root: string): HubBuildJson {
	const git = (...args: string[]) => execFileSync('git', ['-C', root, ...args], {
		encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' }
	}).trim();
	try {
		if (git('rev-parse', '--show-prefix') !== '') return UNKNOWN;
		const [revision, committedAt] = git('log', '-1', '--format=%H %cI').split(' ');
		// 한 커밋에 릴리스가 둘이면 판 번호가 큰 것이 지금 이름이다
		const [tag] = git('for-each-ref', '--points-at', 'HEAD', '--sort=-version:refname', '--format=%(refname:short) %(creatordate:iso-strict)', 'refs/tags/v*').split('\n');
		const [name, date] = tag.split(' ');
		return readHubBuild({
			revision, committedAt, edited: git('status', '--porcelain', '--untracked-files=no') !== '', release: date ? { name, date } : null
		}) ?? UNKNOWN;
	} catch {
		return UNKNOWN;
	}
}

/** 지금 도는 서버의 판. 탭이 제 판과 견주고, 기기마다 무엇이 도는지 확인할 때도 읽는다. */
export const hubBuild = () => Response.json(
	typeof __HUB_BUILD__ === 'undefined' ? UNKNOWN : __HUB_BUILD__, { headers: { 'cache-control': 'no-store' } }
);
