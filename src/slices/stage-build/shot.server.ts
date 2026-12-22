import { randomUUID } from 'node:crypto';
import { link, open, realpath, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { outsideSources } from './bake-output.server.ts';

/** 덱 이름은 경로에 쓰지 않는다. 완성한 파일에만 새 이름을 붙여 이전에 돌려준 그림도 그대로 둔다. */
export async function writeCandidateShot(cacheDir: string, sources: readonly string[], png: Uint8Array): Promise<string> {
	if (await outsideSources(cacheDir, sources) !== cacheDir) throw new Error('캐시 폴더가 바뀌었습니다.');
	const dir = await outsideSources(join(cacheDir, 'exports'), sources, cacheDir);
	if (dir !== join(cacheDir, 'exports')) throw new Error('출력 폴더가 바뀌었습니다.');
	const name = join(dir, 'shot-' + randomUUID());
	const partial = name + '.partial';
	const target = name + '.png';
	const file = await open(partial, 'wx', 0o600);
	try {
		try {
			await file.writeFile(png);
		} finally {
			await file.close();
		}
		if (await realpath(dir) !== dir) throw new Error('출력 폴더가 바뀌었습니다.');
		await link(partial, target);
		return target;
	} finally {
		await unlink(partial);
	}
}
