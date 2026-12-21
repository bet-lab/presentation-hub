import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, stat, unlink, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';

// 글꼴과 그림이 많은 덱도 원래 해상도를 보존한다. 캐시 파일은 하나의 완결된 PNG다.
const LIMIT = 512 * 1024 * 1024;
const PNG = Buffer.from('89504e470d0a1a0a', 'hex');

/** 자체 생성한 PNG의 길이, 논리 크기와 청크별 CRC를 검사한다. 매번 픽셀 전체를 해독하지 않는다. */
function intact(png: Buffer, canvas: { w: number; h: number }): boolean {
	if (png.length < 45 || !png.subarray(0, 8).equals(PNG) || png.toString('ascii', 12, 16) !== 'IHDR') return false;
	if (png.readUInt32BE(16) !== canvas.w || png.readUInt32BE(20) !== canvas.h) return false;
	let data = false;
	for (let at = 8; at + 12 <= png.length;) {
		const end = at + 8 + png.readUInt32BE(at);
		if (end + 4 > png.length || crc32(png.subarray(at + 4, end)) !== png.readUInt32BE(end)) return false;
		const type = png.toString('ascii', at + 4, at + 8);
		if (type === 'IDAT') data = true;
		if (type === 'IEND') return data && end === at + 8 && end + 4 === png.length;
		at = end + 4;
	}
	return false;
}

/** 시작할 때 디스크에서 한 번 복원하고, 그 뒤에는 읽고 쓴 순서대로 갱신한다. */
export function thumbnailCache(root: string, limit = LIMIT) {
	const dir = join(root, 'thumbnails');
	const sizes = new Map<string, number>();
	let total = 0;
	let ready: Promise<void> | undefined;
	const touch = (name: string, size: number) => {
		total += size - (sizes.get(name) ?? 0);
		sizes.delete(name);
		sizes.set(name, size);
	};
	const trim = async () => {
		for (const [name, size] of sizes) {
			if (total <= limit) break;
			sizes.delete(name);
			total -= size;
			await unlink(join(dir, name)).catch(() => {});
		}
	};
	const restore = async () => {
		sizes.clear();
		total = 0;
		await mkdir(dir, { recursive: true });
		const files = [];
		for (const name of await readdir(dir)) {
			if (!/^[a-f0-9]{64}\.png$/.test(name)) continue;
			const info = await stat(join(dir, name)).catch(() => null);
			if (info?.isFile()) files.push({ name, size: info.size, time: info.mtimeMs });
		}
		for (const file of files.sort((a, b) => a.time - b.time)) touch(file.name, file.size);
		await trim();
	};
	const init = () => ready ??= restore().catch((error: unknown) => {
		ready = undefined;
		throw error;
	});
	return {
		async read(key: string, canvas: { w: number; h: number }) {
			await init();
			const name = key + '.png';
			const file = join(dir, name);
			const png = await readFile(file).catch(() => null);
			if (!png || !intact(png, canvas)) return null;
			touch(name, png.length);
			const now = new Date();
			await utimes(file, now, now).catch(() => {});
			return png;
		},
		async publish(key: string, png: Uint8Array, current: () => Promise<boolean>): Promise<boolean> {
			const initialized = init();
			await initialized;
			const name = key + '.png';
			const tmp = join(dir, name + '.' + randomUUID() + '.tmp');
			try {
				try {
					await writeFile(tmp, png, { flag: 'wx' });
				} catch (cause) {
					if (!(cause instanceof Error && 'code' in cause && cause.code === 'ENOENT')) throw cause;
					// 초기화 뒤 폴더가 사라졌다. 같은 폴더에 쓰던 요청들은 한 번의 복구를 함께 기다린다.
					if (ready === initialized) ready = undefined;
					await init();
					await writeFile(tmp, png, { flag: 'wx' });
				}
				if (!await current()) return false;
				await rename(tmp, join(dir, name));
				touch(name, png.length);
				await trim();
				return true;
			} finally {
				await unlink(tmp).catch(() => {});
			}
		}
	};
}
