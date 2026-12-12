import { readFile, realpath, stat } from 'node:fs/promises';
import { extname, isAbsolute, join, relative, sep } from 'node:path';
import { generationsDir } from './builder.server.ts';
import { GenerationId, InvalidGenerationId } from './generation.values.ts';

// 세대 폴더의 파일을 내준다. 세대 폴더 밖으로 나가는 경로, 없는 파일, 폴더는 모두 404 다.
// 열려 있는 플레이어 문서가 앞 세대의 것일 수 있으므로 지금 세대가 아니어도 캐시에 있는 세대는 내준다.

const TYPES: Record<string, string> = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.mjs': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.map': 'application/json; charset=utf-8',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.gif': 'image/gif',
	'.webp': 'image/webp',
	'.avif': 'image/avif',
	'.ico': 'image/x-icon',
	'.woff': 'font/woff',
	'.woff2': 'font/woff2',
	'.ttf': 'font/ttf',
	'.otf': 'font/otf',
	'.mp4': 'video/mp4',
	'.webm': 'video/webm',
	'.mp3': 'audio/mpeg',
	'.wav': 'audio/wav',
	'.wasm': 'application/wasm',
	'.txt': 'text/plain; charset=utf-8'
};

// 이름에 내용 해시가 없는 파일은 매번 다시 확인한다
const UNHASHED = new Set(['player.html', 'manifest.json']);

const notFound = (): Response =>
	new Response('찾을 수 없다', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });

const isInside = (dir: string, file: string): boolean => {
	const rel = relative(dir, file);
	return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
};

/** path 는 세대 폴더 기준의 상대 경로다(/ 로 나눈다). */
export async function serveGenerationFile(cacheDir: string, generation: string, path: string): Promise<Response> {
	const id = GenerationId.parse(generation);
	if (id instanceof InvalidGenerationId) return notFound();
	const segments = path.split('/');
	if (path.includes('\\') || path.includes('\0') || segments.some((s) => s === '' || s === '.' || s === '..')) {
		return notFound();
	}
	try {
		const root = await realpath(join(generationsDir(cacheDir), id.text));
		const file = await realpath(join(root, ...segments));
		if (!isInside(root, file) || !(await stat(file)).isFile()) return notFound();
		const bytes = await readFile(file);
		return new Response(bytes, {
			headers: {
				'content-type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
				'cache-control': UNHASHED.has(path) ? 'no-cache' : 'public, max-age=31536000, immutable',
				'x-content-type-options': 'nosniff'
			}
		});
	} catch {
		return notFound();
	}
}
