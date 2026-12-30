import { readdir, realpath, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { MediaHash } from './media-hash.values.ts';
import type { ReadCheckout } from './ports.ts';

// 매체의 자리. 매체 폴더는 어디서나 같은 배치다: 바이트는 <매체 폴더>/objects/<해시 앞 두 자>/<sha256>, 쓰는 중인 파일은
// <매체 폴더>/tmp/ 에 둔다. 매체 폴더는 셋이다.
// - 기기의 매체 폴더: <내용 리포의 git 공용 폴더>/hub/media. 그 리포의 모든 워크트리가 함께 쓴다. 내용 폴더가 git 워크트리의
//   맨 위일 때만 있다.
// - 내용 폴더의 media/. git 이 추적하는 매체(이 허브 리포의 예제 매체가 그렇다)를 둔다.
// - 이 허브 체크아웃의 예제 내용의 media/. 허브 기본 장면의 미리보기가 가리키는 매체가 여기 있다.
// 메타 파일은 내용 폴더의 media/meta/<앞 두 자>/<sha256>.json 이고 git 이 추적한다.
// 원본과 파생본의 관계 파일은 내용 폴더의 media/derived/<원본 sha256>/ 에 있고 git 이 추적한다.

const OBJECTS = 'objects';
const TMP = 'tmp';
const META = 'meta';
const DERIVED = 'derived';

/** 기기의 매체 폴더. commonDir 는 내용 리포의 git 공용 폴더다 */
export const deviceMediaDir = (commonDir: string): string => join(commonDir, 'hub', 'media');

/** 내용 폴더의 매체 폴더 */
export const contentMediaDir = (contentRoot: string): string => join(contentRoot, 'media');

/** 이 허브 체크아웃의 예제 내용 폴더 */
export const exampleContentDir = (hubRoot: string): string => join(hubRoot, 'examples', 'content');

/** 예제 내용 폴더나 그 안의 실제 자리다. 허브 폴더 아래에서 링크를 거치거나 없으면 null이다. */
export async function realExamplePath(hubRoot: string, path = ''): Promise<string | null> {
	const file = join(exampleContentDir(await realpath(hubRoot)), path);
	return await realpath(file).catch(() => null) === file ? file : null;
}

/** 매체 폴더에서 바이트를 두는 폴더 */
export const objectsDir = (mediaDir: string): string => join(mediaDir, OBJECTS);

/** 매체 폴더에서 쓰는 중인 파일을 두는 폴더 */
export const tmpDir = (mediaDir: string): string => join(mediaDir, TMP);

/** 바이트를 두는 폴더(objects) 안에서 그 해시의 파일 */
export const objectFile = (objects: string, hash: MediaHash): string => join(objects, hash.head, hash.hex);

/** 내용 폴더에서 그 해시의 메타 파일 */
export const metaFile = (contentRoot: string, hash: MediaHash): string =>
	join(contentMediaDir(contentRoot), META, hash.head, `${hash.hex}.json`);

/** 내용 폴더에서 그 원본의 관계 파일을 두는 폴더. 관계 파일 하나가 그 원본의 파생본 하나다(이름은 derived.wire.ts) */
export const derivedDir = (contentRoot: string, original: MediaHash): string => join(contentMediaDir(contentRoot), DERIVED, original.hex);

/**
 * 매체의 바이트를 찾는 폴더들(objects). 앞에서부터 차례로 찾는다: 기기의 매체 폴더(내용 폴더가 git 워크트리의 맨 위일 때만),
 * 내용 폴더의 것, 이 허브 체크아웃의 예제 내용의 것. 내용 폴더가 git 워크트리인지 읽지 못하면 던진다
 */
export async function objectHomes(o: { contentRoot: string; hubRoot: string }, readCheckout: ReadCheckout): Promise<string[]> {
	return (await shelfHomes(o, readCheckout)).visual;
}

/** 문서는 공용 기기에만 둔다. 그림과 영상은 작업 폴더와 예제에서도 찾는다. */
export async function shelfHomes(o: { contentRoot: string; hubRoot: string }, readCheckout: ReadCheckout) {
	const checkout = await readCheckout(o.contentRoot);
	const device = checkout === null ? null : objectsDir(deviceMediaDir(checkout.commonDir));
	const visual = [objectsDir(contentMediaDir(o.contentRoot)), objectsDir(contentMediaDir(exampleContentDir(o.hubRoot)))];
	if (device !== null) visual.unshift(device);
	return { device, visual };
}

/** 매체 뿌리와 objects, 내용의 메타·관계 폴더를 보호한다. 첫 층의 링크만 따라가고 매체별 파일 목록은 읽지 않는다. */
export async function mediaSourcePaths(o: { contentRoot: string; hubRoot: string }, readCheckout: ReadCheckout): Promise<string[]> {
	const paths = (await objectHomes(o, readCheckout)).flatMap((folder) => [dirname(folder), folder]);
	for (const part of [META, DERIVED]) {
		const root = join(contentMediaDir(o.contentRoot), part);
		const entries = await readdir(root, { withFileTypes: true }).catch((error: unknown) => {
			if (error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return [];
			throw error;
		});
		paths.push(root);
		for (const entry of entries) {
			if (!entry.isSymbolicLink()) continue;
			if (part === META ? !/^[0-9a-f]{2}$/.test(entry.name) : !(MediaHash.parse(entry.name) instanceof MediaHash)) continue;
			const path = join(root, entry.name);
			const info = await stat(path).catch((error: unknown) => {
				if (error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'ELOOP')) return null;
				throw error;
			});
			if (info?.isDirectory()) paths.push(path);
		}
	}
	return paths;
}
