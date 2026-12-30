import { createHash, randomUUID } from 'node:crypto';
import { constants, lstatSync, realpathSync } from 'node:fs';
import { mkdir, open, readdir, readFile, rename, rmdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { volume } from '../../platform/volume.server.ts';
import { setTimeout as delay } from 'node:timers/promises';
import { withPublicationLock } from './bake-publish-lock.server.ts';

export const usageDir = (cacheDir: string) => join(cacheDir, '.hub-generations-v1');

/** 경로가 같아 보여도 뿌리와 하위 폴더가 다시 생긴 경우는 같은 캐시가 아니다. */
export function directoryStamp(path: string, device = volume): string {
	const info = lstatSync(path, { bigint: true });
	if (!info.isDirectory() || realpathSync(path) !== path) throw new Error('세대 캐시 폴더가 바뀌었다');
	return [device(info.dev), info.ino, info.birthtimeNs].join('-');
}

/** 사용 중에는 실제 경로와 종류만 확인한다. 정리용으로 위치를 기록할 때만 볼륨을 조회한다. */
export async function usageHome(cacheDir: string) {
	directoryStamp(cacheDir, String);
	const dir = usageDir(cacheDir);
	await mkdir(dir, { recursive: true, mode: 0o700 });
	directoryStamp(dir, String);
	return dir;
}

/** 정리는 기다리지 않는다. 읽기와 게시 쪽만 짧은 등록 구간의 경합을 기다린다. */
async function register(dir: string, run: () => Promise<void>) {
	for (let attempt = 0; attempt < 200; attempt++) {
		if (await withPublicationLock(dir, async () => {
			await run();
			return true;
		})) return;
		await delay(10);
	}
	throw new Error('세대 사용을 등록하지 못했다');
}

/** 빌더가 id를 정하기 전부터 부모가 그 결과를 게시할 때까지의 틈을 막는다. */
export async function withGenerationJob<T>(cacheDir: string, run: () => Promise<T>): Promise<T> {
	await mkdir(cacheDir, { recursive: true });
	const dir = await usageHome(cacheDir);
	const marker = join(dir, `job-${process.pid}-${randomUUID()}`);
	await register(dir, () => mkdir(marker));
	try {
		return await run();
	} finally {
		directoryStamp(dir, String);
		await rmdir(marker);
	}
}

/** 종료 통지가 없는 발표·카드의 지연 청크는 감시 중단 뒤에도 이 서버가 계속 내준다. */
export async function holdGeneration(cacheDir: string, id: string) {
	if (!/^[a-f0-9]{16}$/.test(id)) throw new Error('열 수 없는 세대 이름이다');
	const dir = await usageHome(cacheDir);
	const pin = join(dir, `open-${id}-${process.pid}`);
	if (lstatSync(pin, { throwIfNoEntry: false })?.isDirectory()) {
		// 서버 재시작을 사이에 둔 탭도 마지막 파일 요청부터 한 보관 기간 동안 이어 읽을 수 있다.
		const marker = await open(pin, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
		try {
			const now = new Date();
			await marker.utimes(now, now);
		} finally {
			await marker.close();
		}
		return;
	}
	await register(dir, async () => {
		await mkdir(pin, { recursive: true });
		directoryStamp(pin, String);
	});
}

export async function readHeads(path: string): Promise<string[]> {
	const file = lstatSync(path, { throwIfNoEntry: false });
	if (!file) return [];
	if (!file.isFile() || file.nlink !== 1) throw new Error('게시한 세대 기록을 확인할 수 없다');
	const ids = await readFile(path, 'utf8');
	if (!/^[a-f0-9]{16}(?:,[a-f0-9]{16})?$/.test(ids)) throw new Error('게시한 세대 기록이 잘못됐다');
	return ids.split(',');
}

/** 라이브와 각 작업 공간의 최근 두 판을 재시작과 감시 한도에서 밀려난 뒤에도 남긴다. */
export async function rememberGeneration(cacheDir: string, contentRoot: string, id: string) {
	const dir = await usageHome(cacheDir);
	const key = createHash('sha256').update(contentRoot).digest('hex');
	const path = join(dir, 'heads-' + key);
	if (!/^[a-f0-9]{16}$/.test(id)) throw new Error('기억할 수 없는 세대 이름이다');
	await register(dir, async () => {
		// 한 캐시와 작업 경로를 여러 서버가 보더라도 각 서버의 현재·직전 판은 서로 밀어내지 않는다.
		// 실제로 문서나 파일을 내준 판은 별도 open 표식이 남으므로 여기서 감시 판을 돌려도 된다.
		const prefix = `watch-${process.pid}-${key}-`;
		const watches = (await readdir(dir)).filter((name) => name.startsWith(prefix));
		const current = watches[0]?.slice(prefix.length).split('-') ?? [];
		if (watches.length > 1 || current.length > 2 || current.some((value) => !/^[a-f0-9]{16}$/.test(value))) {
			throw new Error('감시 중인 세대를 확인할 수 없다');
		}
		if (current[0] !== id) {
			const mark = prefix + [id, ...current.slice(0, 1)].join('-');
			await mkdir(join(dir, mark));
			if (watches.length) await rmdir(join(dir, watches[0]));
		}
		const previous = await readHeads(path);
		if (previous[0] === id) return;
		const tmp = join(dir, '.heads-' + randomUUID());
		await writeFile(tmp, [id, ...previous.slice(0, 1)].join(','), { flag: 'wx', mode: 0o600 });
		await rename(tmp, path);
	});
}
