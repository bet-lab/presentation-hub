import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath, rename, rmdir } from 'node:fs/promises';
import { join } from 'node:path';
import { volume } from '../../platform/volume.server.ts';

/** 그림과 정리 기록을 함께 새로 만들 때만 관리 대상으로 인정한다. 기존 PNG를 읽을 때 소유권을 얻지 않는다. */
async function home(root: string) {
	const dir = join(root, '.hub-thumbnails-v1');
	if (await realpath(join(root, 'thumbnails')) !== join(root, 'thumbnails')) throw new Error('그림 캐시 경로가 바뀌었다');
	await mkdir(dir, { recursive: true, mode: 0o700 });
	if (await realpath(dir) !== dir) throw new Error('그림 사용 기록 경로가 바뀌었다');
	return dir;
}

/** 정리 쪽도 사용 표식을 살피고, 읽기는 열린 파일에서만 끝낸다. 다른 프로세스가 교체한 새 파일의 시간을 바꾸지 않는다. */
export async function readThumbnail(root: string, file: string, intact: (png: Buffer) => boolean) {
	const dir = await home(root);
	const readers = join(dir, 'readers');
	await mkdir(readers, { recursive: true, mode: 0o700 });
	if (await realpath(readers) !== readers) throw new Error('그림 사용 폴더가 바뀌었다');
	const marker = join(readers, `read-${process.pid}-${randomUUID()}`);
	await mkdir(marker);
	try {
		const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
		try {
			if (!(await handle.stat()).isFile()) return null;
			const png = await handle.readFile();
			if (!intact(png)) return null;
			const now = new Date();
			await handle.utimes(now, now);
			return png;
		} finally {
			await handle.close();
		}
	} finally {
		await rmdir(marker);
	}
}

/** 정리하는 쪽은 이름에 든 파일·폴더의 기기, inode와 생성 시각, 내용 해시를 모두 다시 확인한다. */
export async function publishThumbnail(root: string, key: string, tmp: string, png: Uint8Array, current: () => Promise<boolean>) {
	const dir = await home(root);
	const parent = join(root, 'thumbnails');
	const hash = createHash('sha256').update(png);
	for (const path of [root, parent, dir, tmp]) {
		const stat = await lstat(path, { bigint: true });
		hash.update([volume(stat.dev), stat.ino, stat.birthtimeNs].join('-'));
	}
	if (!await current()) return false;
	await rename(tmp, join(parent, key + '.png'));
	await mkdir(join(dir, key + '-' + hash.digest('hex'))).catch((error: unknown) => {
		console.error('그림 정리 기록을 남기지 못했다', error);
	});
	return true;
}
