import { realpathSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { SceneRoot } from './scenes/collect.ts';

// 내용 리포의 경로들. root 는 실제 경로이고 나머지는 그 아래 자리다(7.2절).
export type ContentPaths = { root: string; scenes: string; themes: string; decks: string; media: string; library: string };

export class ContentPathError extends Error {
	override name = 'ContentPathError';
}

// PRESENTATION_CONTENT 의 값을 내용 경로로 바꾼다. 값이 없으면 허브의 examples/content 를 쓴다.
// 상대 경로는 cwd 기준으로 풀고, 심볼릭 링크와 끝 슬래시는 실제 경로로 정리한다.
export function resolveContentPaths(value: string | undefined, hubRoot: string, cwd: string = process.cwd()): ContentPaths {
	const given = value ? resolve(cwd, value) : join(hubRoot, 'examples/content');
	let root: string;
	try {
		root = realpathSync(given);
	} catch (e) {
		throw new ContentPathError(`내용 폴더가 없다: ${given}`, { cause: e });
	}
	if (!statSync(root).isDirectory()) throw new ContentPathError(`내용 경로가 폴더가 아니다: ${given}`);
	return {
		root,
		scenes: join(root, 'scenes'),
		themes: join(root, 'themes'),
		decks: join(root, 'decks'),
		media: join(root, 'media'),
		library: join(root, 'library')
	};
}

// 장면을 찾는 두 뿌리. 개발 서버와 굽기가 이 함수 하나로 뿌리를 얻는다.
export function sceneRoots(hubRoot: string, c: ContentPaths): SceneRoot[] {
	return [
		{ dir: join(hubRoot, 'src/scenes'), origin: 'builtin' },
		{ dir: c.scenes, origin: 'content' }
	];
}
