import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { isFileLoadingAllowed, type Plugin } from 'vite';
import type { ContentPaths } from './content.ts';

// Vite 8.4 의 server.fs.deny 기본값. 차단 목록을 주면 기본값을 대신하므로 그대로 옮겨 둔다.
// Vite를 올려 기본값이 바뀌면 단위 시험이 알린다.
export const VITE_DEFAULT_DENY: readonly string[] = [
	'.env',
	'.env.*',
	'*.{crt,pem,key,p12,pfx,cer,der}',
	'.npmrc',
	'.yarnrc.yml',
	'**/.git/**'
];

// 허용은 허브 뿌리와 내용의 scenes·themes 만 정확한 경로로 적는다(searchForWorkspaceRoot 는 쓰지 않는다).
// 차단은 Vite의 기본값에 내용의 decks·media·library 를 더한다(7.2절).
export function fsBoundary(hubRoot: string, c: ContentPaths): { allow: string[]; deny: string[] } {
	return {
		allow: [hubRoot, c.scenes, c.themes],
		deny: [...VITE_DEFAULT_DENY, ...[c.decks, c.media, c.library].map((dir) => `${escapeGlob(dir)}/**`)]
	};
}

// 경로 안의 글자가 glob 문법으로 읽히지 않게 한다. 예: 'talks (2026)' 의 괄호.
function escapeGlob(path: string): string {
	return path.replace(/[\\*?[\]{}()!+@|^$]/g, '\\$&');
}

// Vite는 허용·차단을 요청한 경로로 판정한다. 허용 폴더 안의 링크가 덱 파일을 가리켜도 그대로는 막히지 않는다.
// 이 미들웨어는 요청을 파일 경로로 풀어 실제 경로를 구하고, 그 경로를 Vite의 판정 함수로 다시 본다.
// 그래서 실제 설정의 허용·차단(기본 차단 목록, 내용의 decks·media·library, SvelteKit이 더한 허용 경로)이
// 실제 경로에 그대로 걸린다.
export function realpathGuard(hubRoot: string): Plugin {
	return {
		name: 'presentation-hub:realpath-guard',
		configureServer(server) {
			server.middlewares.use((req, res, next) => {
				const file = requestedFile(req.url, hubRoot);
				if (file === null) return next();
				let real: string;
				try {
					real = realpathSync(file);
				} catch {
					// 없는 파일은 다음 미들웨어가 다룬다.
					return next();
				}
				if (isFileLoadingAllowed(server.environments.client.config, real)) return next();
				res.statusCode = 403;
				res.setHeader('Content-Type', 'text/plain; charset=utf-8');
				res.end('403 Forbidden');
			});
		}
	};
}

// /@fs/<경로> 와 뿌리 기준 주소를 파일 경로로 푼다. 질의와 조각을 떼고 퍼센트를 푼다.
function requestedFile(url: string | undefined, root: string): string | null {
	if (!url) return null;
	let path: string;
	try {
		path = decodeURIComponent(url.split(/[?#]/, 1)[0]!);
	} catch {
		return null;
	}
	if (path.startsWith('/@fs/')) return path.slice('/@fs'.length);
	if (!path.startsWith('/')) return null;
	return join(root, path);
}
