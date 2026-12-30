import { lstatSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { resolveLinkInsideSync } from '../../platform/resolve-link.server.ts';
import { ContentPackageFile, TrackedPath } from './generation.values.ts';
import type { BuildRequestJson, FontNoticeFolderJson, SourcePinJson } from './generation.wire.ts';
import { readSource, scenePathKey, sourceLinkTarget, sourceStamp } from './scene-source.server.ts';
import { themeChanges, themeTargets } from './theme-links-watch.server.ts';
import { isFontNotice } from './theme-notices.server.ts';
import type { WatchChangeJson } from './watch.server.ts';

export type SourceUse = { scenes: readonly string[]; theme: string };

/** 마지막 성공 세대에서 이 모듈을 쓴 장면을 찾는다. 범위를 모르면 다음 성공 전까지 판정을 보류한다. */
export function affected(
	{ base, path }: WatchChangeJson, inputs: ReadonlyMap<string, string[]>, fontNoticeFolders: readonly FontNoticeFolderJson[] = [],
	addedFileGlobs?: readonly string[]
): (source: SourceUse) => boolean {
	const parts = path?.split(/[/\\]/) ?? [];
	const [area, name] = parts;
	if (area === 'themes' && name) {
		const themes = new Set([name]);
		if (isFontNotice(parts.at(-1) ?? '')) {
			const folder = parts.slice(0, -1).join('/');
			for (const [root, dir, id] of fontNoticeFolders) {
				if (base === root && dir === folder) themes.add(id);
			}
		}
		return (source) => themes.has(source.theme);
	}
	// 뿌리째 바뀌면 반대편 뿌리의 어떤 장면과 이름이 겹칠지 알 수 없다.
	if (area === 'scenes' && name) {
		const depth = parts.length;
		while (parts.length) {
			// 하위 경로의 사용자(빈 glob, 끊긴 링크 포함)를 먼저 찾는다. 새 장면 파일의 그림 확인만
			// 뿌리 전체 대신 뿌리 glob과 반대편의 같은 이름에 대조한다.
			if (parts.length === 1 && depth > 2 && addedFileGlobs) {
				return (source) => source.scenes.some((id) => id === name || addedFileGlobs.includes(id));
			}
			const owners = inputs.get(scenePathKey(base, parts.join('/')));
			if (owners?.length) {
				const ids = new Set(owners);
				// 새 경로나 장면 폴더 자체의 교체는 다른 뿌리의 같은 id와 충돌할 수 있다.
				// 이미 아는 공유 파일의 저장은 여전히 그 파일을 쓰는 장면에만 알린다.
				if (depth === 2 || parts.length < depth) ids.add(name);
				return (source) => source.scenes.some((id) => ids.has(id));
			}
			parts.pop();
		}
	}
	return () => true;
}

/** 목록을 읽은 뒤 사라진 경로는 사본의 기록과 삭제로 대조한다. 그 밖의 읽기 오류는 숨기지 않는다. */
function present<T>(read: () => T): T | undefined {
	try {
		return read();
	} catch (error) {
		if (error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return;
		throw error;
	}
}

/** 뿌리 밖이나 없는 곳을 가리키는 테마 링크, 그리고 링크로 바꾼 테마 뿌리의 서명. 빌드가 거절한다 */
const BROKEN_LINK = 'invalid';

/** 링크의 서명. 사본으로 옮긴 대상 이름을 쓴다. 대상이 장면 뿌리 밖이거나 없는 장면 링크는 원본으로 세지 않는다. */
function linkStamp(base: WatchChangeJson['base'], top: 'scenes' | 'themes', actual: string, file: string): string | undefined {
	let real: string | null;
	try {
		const link = top === 'scenes' ? resolveLinkInsideSync(actual, file) : { path: file };
		real = 'path' in link ? realpathSync.native(link.path) : null;
	} catch { real = null; }
	const target = sourceLinkTarget(base, top, actual, real);
	if (target !== null) return 'link:' + target;
	return top === 'themes' ? BROKEN_LINK : undefined;
}

/**
 * 사본을 만들 때와 같은 실제 파일과 링크만 본다. 폴더 시각은 무관한 형제 파일을 써도 달라진다.
 * 링크를 따라 폴더를 거듭 훑지 않는다. 대상은 제 경로에서, 링크는 사본으로 옮긴 대상 이름으로 대조한다.
 */
function originals(root: string, base: WatchChangeJson['base']) {
	const files = new Map<string, string>();
	for (const top of ['scenes', 'themes'] as const) {
		const folder = join(root, top);
		const info = present(() => lstatSync(folder, { throwIfNoEntry: false }));
		if (!info) continue;
		if (info.isSymbolicLink()) {
			if (top === 'themes') files.set(top, BROKEN_LINK);
			continue;
		}
		const actual = present(() => realpathSync.native(folder));
		if (!actual) continue;
		const visit = (dir: string, prefix: string) => {
			for (const entry of present(() => readdirSync(dir, { withFileTypes: true })) ?? []) {
				const name = prefix + '/' + entry.name;
				if ((top === 'scenes' && sep === '/' && entry.name.includes('\\')) || !TrackedPath.parse(base, name)) continue;
				const file = join(dir, entry.name);
				if (entry.isDirectory()) visit(file, name);
				else if (entry.isSymbolicLink()) {
					const link = linkStamp(base, top, actual, file);
					if (link) files.set(name, link);
				} else if (entry.isFile()) {
					const state = present(() => lstatSync(file, { bigint: true, throwIfNoEntry: false }));
					if (state) files.set(name, sourceStamp(state));
				}
			}
		};
		visit(actual, top);
	}
	if (base === 'content') {
		for (const { name } of ContentPackageFile.WATCHED) {
			const file = present(() => statSync(join(root, name), { bigint: true, throwIfNoEntry: false }));
			if (file) files.set(name, sourceStamp(file));
		}
	}
	return files;
}

function sourceRoots(roots: BuildRequestJson) {
	return [
		{ base: 'hub-src', root: join(roots.hubRoot, 'src') },
		{ base: 'content', root: roots.contentRoot }
	] as const;
}

/** 지금 원본의 이름과 서명. 파일을 열지 않아 내용의 해시는 없다. 읽지 못한 폴더가 있으면 던진다. */
export function sourceState(roots: BuildRequestJson): SourcePinJson[] {
	return sourceRoots(roots).flatMap(({ base, root }) =>
		[...originals(root, base)].map(([name, stamp]): SourcePinJson => [base, name, stamp]));
}

/** 링크 하나의 지금 서명. originals 가 적는 것과 같다. */
function currentLink(root: string, base: WatchChangeJson['base'], path: string): string | undefined {
	const file = join(root, path);
	if (path === 'themes') return lstatSync(file).isSymbolicLink() ? BROKEN_LINK : undefined;
	const top = path.startsWith('themes/') ? 'themes' : 'scenes';
	return linkStamp(base, top, realpathSync.native(join(root, top)), file);
}

/**
 * 그 경로가 since(밀리초) 뒤로 그대로인지. 경로 하나만 봐서 알림이 몰려와도 원본을 거듭 훑지 않는다.
 * 서명을 아는 파일은 서명으로 견준다. 링크와 서명이 없는 이름(지운 파일, 저장이 잠깐 쓰는 임시 이름, 폴더)은 그 이름과 그것이 든 폴더의
 * 바뀐 시각으로 본다. 폴더에서 이름이 생기거나 사라지거나 옮겨지면 폴더의 시각도 바뀐다. 링크는 서명도 견준다. 감시 밖의 중간 링크가
 * 바뀌면 가리키는 곳이 달라져도 링크 자신과 폴더의 시각은 그대로다. 알 수 없으면 던진다.
 */
export function untouched(roots: BuildRequestJson, { base, path }: { base: SourcePinJson[0]; path: string }, stamp: string | undefined, since: number): boolean {
	const root = sourceRoots(roots).find((source) => source.base === base)?.root;
	if (!root) return false;
	let at = join(root, path);
	const link = stamp === BROKEN_LINK || stamp?.startsWith('link:');
	if (stamp && !link) {
		const file = present(() => statSync(at, { bigint: true, throwIfNoEntry: false }));
		return file !== undefined && sourceStamp(file) === stamp;
	}
	if (link && currentLink(root, base, path) !== stamp) return false;
	const own = present(() => lstatSync(at, { throwIfNoEntry: false }));
	if (own && own.ctimeMs >= since) return false;
	while (at !== root) {
		at = dirname(at);
		// 폴더째 지웠으면 남아 있는 가장 가까운 폴더를 본다.
		const folder = present(() => statSync(at, { throwIfNoEntry: false }));
		if (folder) return folder.ctimeMs < since;
	}
	return false;
}

/** 경로를 열거나 읽던 중 외부에서 파일을 바꿨다면 감시에 넘긴다. 같은 파일의 입출력 장애는 복구가 필요하다. */
export async function readLiveSource(path: string, follow = false) {
	try {
		return await readSource(path, follow);
	} catch (cause) {
		if (cause instanceof Error && 'code' in cause &&
			(cause.code === 'ENOENT' || cause.code === 'ENOTDIR' || cause.code === 'ELOOP' || cause.code === 'ESTALE')) return null;
		throw cause;
	}
}

/** 검증 사본의 inode는 라이브에서 쓸 수 없다. 실제 뿌리에서 찾은 경로만 열고, 빌더가 읽은 바이트와 같을 때만 새 상태를 남긴다. */
export async function liveSourcePins(roots: BuildRequestJson, pins: SourcePinJson[]): Promise<SourcePinJson[] | null> {
	const live: SourcePinJson[] = [];
	for (const { base, root } of sourceRoots(roots)) {
		const fixed = new Map(pins.filter(([from]) => from === base).map((pin) => [pin[1], pin]));
		const current = originals(root, base);
		if (current.size !== fixed.size) return null;
		for (const [name, stamp] of current) {
			const pin = fixed.get(name);
			if (!pin) return null;
			if (stamp.startsWith('link:')) {
				if (stamp !== pin[2]) return null;
				live.push([base, name, stamp]);
			} else {
				const from = await readLiveSource(join(root, name), ContentPackageFile.WATCHED.some((file) => file.name === name));
				if (!from || from.stamp !== stamp || from.digest !== pin[3]) return null;
				live.push([base, name, stamp, from.digest]);
			}
		}
	}
	return live.length === pins.length ? live : null;
}

/** 뿌리 하나의 이름과 서명 */
function stampsOf(pins: SourcePinJson[], base: WatchChangeJson['base']) {
	const stamps = new Map<string, string>();
	for (const [from, path, stamp] of pins) if (from === base) stamps.set(path, stamp);
	return stamps;
}

/** 직전 훑기가 아니라 빌더가 실제로 연 파일을 기준으로 한다. 사라진 경로와 새 경로도 감시와 같은 판정을 거친다. */
export function sourceChanges(roots: BuildRequestJson, pins: SourcePinJson[]) {
	const sources = sourceRoots(roots).map(({ base, root }) => {
		const fixed = stampsOf(pins, base);
		return { base, root, fixed, links: themeTargets(fixed) };
	});
	/** 방금 잰 상태(sourceState)가 있으면 다시 훑지 않고 그것과 견준다. */
	const compare = (now?: SourcePinJson[]): WatchChangeJson[] => {
		const changes: WatchChangeJson[] = [];
		for (const { base, root, fixed, links } of sources) {
			const current = now ? stampsOf(now, base) : originals(root, base);
			const changed = new Set<string>();
			for (const name of new Set([...fixed.keys(), ...current.keys()])) {
				if (current.get(name) !== fixed.get(name)) changed.add(name);
			}
			// 새로 훑지 않는다. 같은 시점에 읽은 링크와 사본의 링크를 함께 따라간다.
			for (const path of themeChanges(changed, links, themeTargets(current))) {
				changes.push({ base, path, build: true });
			}
		}
		return changes;
	};
	const from = (base: WatchChangeJson['base']) => sources.find((source) => source.base === base);
	compare.links = (base: WatchChangeJson['base']) => from(base)?.links;
	// 장면 폴더에 선언만 있던 세대를 거친 뒤 진입 파일을 더해도 새 파일이다. 변경과 삭제는 제외한다.
	compare.added = ({ base, path }: WatchChangeJson) => pins.length > 0 && path !== null && from(base)?.fixed.has(path) === false;
	return compare;
}
