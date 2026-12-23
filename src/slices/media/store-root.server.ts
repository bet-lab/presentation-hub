/**
 * 매체 폴더의 자리만 본다. 설치 스크립트가 의존성을 설치하기 전에도 같은 검사를 부르므로
 * (scripts/verify-sync-settings.ts) 이 파일과 그 아래에서는 외부 패키지를 불러오지 않는다.
 */
import type { BigIntStats } from 'node:fs';
import { lstat, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { MediaStoreUnavailable } from './store.values.ts';

export const isError = (error: unknown, code: string): boolean => error instanceof Error && 'code' in error && error.code === code;
export const same = (a: BigIntStats, b: BigIntStats): boolean => a.dev === b.dev && a.ino === b.ino;

export async function inspect(path: string): Promise<BigIntStats | null> {
	try {
		return await lstat(path, { bigint: true });
	} catch (error) {
		if (isError(error, 'ENOENT')) return null;
		throw error;
	}
}

/** 뿌리와 그 위의 링크, 같은 이름으로 갈아 끼운 디렉터리를 거절한다. */
export async function pin(root: string): Promise<() => Promise<void>> {
	if (!isAbsolute(root) || resolve(root) !== root || dirname(root) === root) throw new Error('매체 뿌리가 잘못됐습니다.');
	const first = await lstat(root, { bigint: true });
	const check = async () => {
		const now = await lstat(root, { bigint: true });
		if (!now.isDirectory() || !same(first, now) || await realpath(root) !== root) {
			throw new Error('매체 뿌리가 달라졌습니다.');
		}
	};
	await check();
	return check;
}

/** Git도 objects/<앞 두 자>를 사용한다. 설정을 잘못 가리킨 경우 그 안에 매체 파일을 섞지 않는다. */
export async function pinStoreFolder(path: string): Promise<() => Promise<void>> {
	const check = await pin(path);
	if (path.split(sep).includes('.git') || await inspect(join(path, '.git')) ||
		(await inspect(join(path, 'HEAD')) && await inspect(join(path, 'objects')))) {
		throw new Error('Git 저장소와 매체 저장소가 겹칩니다.');
	}
	return check;
}

/** 허브·내용·실험·Git 공용 폴더와 겹치지 않아야 한다. .git 파일을 쓰는 수동 워크트리 밑도 원격으로 사용할 수 없다. */
export async function separateStoreFolder(folder: string, site: { hubRoot: string; contentRoot: string; commonDir: string }) {
	const roots = [site.hubRoot, site.contentRoot, site.contentRoot + '.workspaces', site.commonDir];
	if (roots.some((root) => root === folder || root.startsWith(folder + sep) || folder.startsWith(root + sep))) {
		throw new MediaStoreUnavailable();
	}
	for (let parent = dirname(folder); parent !== dirname(parent); parent = dirname(parent)) {
		if (await inspect(join(parent, '.git')).catch((cause: unknown) => { throw MediaStoreUnavailable.from(cause); })) {
			throw new MediaStoreUnavailable();
		}
	}
}
