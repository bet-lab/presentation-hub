import { lstatSync, readdirSync, readlinkSync, realpathSync, statSync, watch, type FSWatcher, type Stats } from 'node:fs';
import { join } from 'node:path';
import { ContentPackageFile, TrackedPath } from './generation.values.ts';
import { sourceLinkTarget } from './scene-source.server.ts';
import { themeLinks } from './theme-links-watch.server.ts';

// 감시를 건 폴더(허브의 src/, 내용 뿌리) 아래의 변화를 그 폴더 기준의 상대 경로로 알린다.
//
// macOS(FSEvents)와 Windows 는 운영체제의 재귀 감시를 쓴다. 기기가 바쁘면 이 알림도 늦거나 아예 오지 않는다. 여기서는 감시를
// 건 직후에 한 번만 전체를 견주고, 그 뒤에 빠진 알림은 lost-changes.server.ts 가 따로 찾는다.
// Linux 의 Node 는 재귀 감시를 파일마다 따라가는 식으로 흉내 내는데, 이름을 바꿔 덮어쓴 파일은 그 뒤로 놓친다(Node 26.5.0 에서 두 번째
// 이름 바꾸기 저장과 그 뒤의 제자리 쓰기를 알리지 않았다). 폴더마다 감시를 거는 길은 폴더를 바꿔 넣거나(inode 를 다시 쓰기도 한다)
// 링크가 같은 폴더를 가리킬 때 놓쳤다.
// 그래서 그 밖의 기기에서는 알림을 믿지 않고 POLL_MS 마다 세대에 드는 경로를 훑어 견준다.
// - 뿌리 바로 아래의 항목은 모두 본다(세대에 들지 않는 것은 감시가 가린다). 그 안으로는 세대에 드는 폴더(scenes, themes)만
//   들어간다. 그 아래에서는 node_modules 와 . 으로 시작하는 폴더 안에 들어가지 않는다.
// - 항목마다 종류, 크기, 바뀐 시각(mtime, ctime), inode, 링크면 그 대상 글을 견준다(폴더는 inode 와 ctime). 세대에 드는 링크가
//   파일을 가리키면 대상 파일의 크기·시각·inode 도 견준다(빌드는 링크를 따라 읽는다). 폴더로 가는 링크는 따라 들어가지 않고
//   링크 글과 최종 상대 대상을 본다(뿌리 안의 대상 폴더는 제 경로로 훑는다). 장면 뿌리 자체가 링크면 한 번 따라간다.
// - 첫 훑기는 감시를 만들 때 바로 한다. 그래서 그 뒤의 변화는 첫 빌드가 읽은 뒤에 생겼어도 다음 훑기가 찾는다.
// - 훑는 사이 사라진 항목은 없어진 것으로 본다. 세대에 드는 항목을 읽지 못하면(EIO, EACCES 등) 그 자리의 서명에 오류를 적고
//   그 아래는 앞 훑기를 그대로 두며, 알리고 훑기는 이어 간다. 세대에 드는지는 링크 자신의 경로로 가린다. 세대에 들지 않는
//   경로의 항목은 읽지 못해도 넘어가고, 그런 링크는 대상을 읽지 않는다.
//   같은 크기로 시각이 같은 눈금 안에서 두 번 쓴 것은 가려내지 못한다(시각은 ms 아래까지 견준다).
// - 훑기는 저장의 한가운데를 볼 수 있다(파일을 자른 뒤 내용을 쓰기 전). 그래서 훑기 한 번을 마칠 때마다 scanned 로 알리고,
//   감시 빌드는 그것으로 변화가 멎었는지를 가린다(watch.server.ts).

/** 운영체제의 재귀 감시(native)와 훑어 견주기(poll). 시험이 고를 수 있다 */
export type WatchMode = 'native' | 'poll';

/** 이 기기에서 쓰는 감시 */
export const DEFAULT_WATCH_MODE: WatchMode = process.platform === 'darwin' || process.platform === 'win32' ? 'native' : 'poll';

/** 훑는 사이 */
const POLL_MS = 250;

export type TreeWatch = { close(): void; scan?(): void };
/** 검증한 세대를 채택할 때 그 직후의 파일을 다음 대조의 기준으로 삼는다. */
type GenerationTree = TreeWatch & { checkpoint(): void };

const isSkippedDir = (name: string): boolean => name.startsWith('.') || name === 'node_modules';

const kindOf = (s: Stats): string => (s.isSymbolicLink() ? 'l' : s.isDirectory() ? 'd' : 'f');

/** 훑지 못한 항목. path 는 뿌리 기준의 상대 경로(뿌리는 .)다 */
type Problem = { path: string; error: unknown };

const codeOf = (error: unknown): string => (error instanceof Error && 'code' in error ? String(error.code) : 'unknown');

/** 읽는 사이 사라졌다(ENOENT, ENOTDIR) */
const GONE = Symbol('gone');
/** 읽지 못했다(EIO, EACCES 등). unreadable 은 그 오류다 */
type Unreadable = { readonly unreadable: unknown };
const isUnreadable = (value: unknown): value is Unreadable => typeof value === 'object' && value !== null && 'unreadable' in value;
const attempt = <T>(read: () => T): T | typeof GONE | Unreadable => {
	try {
		return read();
	} catch (error) {
		const code = codeOf(error);
		return code === 'ENOENT' || code === 'ENOTDIR' ? GONE : { unreadable: error };
	}
};

/** 사본에 쓰는 상대 대상만 돌려준다. 바깥 중간 링크가 바뀌면 링크 글과 최종 파일의 inode가 같아도 대상이 달라진다. */
function targetOf(root: string, base: 'hub-src' | 'content', child: string) {
	const top = child.startsWith('themes/') ? 'themes' : 'scenes';
	return sourceLinkTarget(base, top, realpathSync.native(join(root, top)), realpathSync.native(join(root, child)));
}

/**
 * 상대 경로 → 그 항목의 서명과, 훑지 못한 항목. 읽는 사이 사라진 항목은 뺀다.
 * 세대에 드는 항목(TrackedPath)을 읽지 못하면 그 항목의 서명에 오류를 적고, 그 아래는 앞 훑기의 서명을 그대로 두며 알린다. 모두 지워졌다가
 * 다시 생긴 것으로 보이지 않게 하고, 훑기 전체는 멈추지 않는다. 세대에 들지 않는 항목을 읽지 못하면 그냥 넘어간다.
 */
function snapshotOf(
	root: string,
	base: 'hub-src' | 'content',
	previous: ReadonlyMap<string, string>,
	only?: 'scenes' | 'themes'
): { entries: Map<string, string>; problems: Problem[]; links: Map<string, string | null> } {
	const out = new Map<string, string>();
	const links = new Map<string, string | null>();
	const problems: Problem[] = [];
	const tracked = (rel: string): boolean => rel === '' || TrackedPath.parse(base, rel) !== null;
	// 앞 훑기의 그 아래를 그대로 둔다(그 자리 자체는 빼고. 뿌리의 상태는 빈 경로에 적는다)
	const keepBelow = (rel: string): void => {
		for (const [key, sig] of previous) if (key !== '' && (rel === '' || key.startsWith(`${rel}/`))) out.set(key, sig);
	};
	// 세대에 드는 항목을 읽지 못했다. 그 자리의 서명에 오류를 적어, 막힐 때와 풀릴 때 모두 바뀐 것으로 알린다(빌드가 그 상태를
	// 따라간다). 그 아래는 앞 훑기를 그대로 둔다
	const unreadable = (rel: string, error: unknown): void => {
		if (!tracked(rel)) return;
		// 뿌리를 읽지 못하면 빈 경로에 적는다. 그 변화는 무엇이 바뀌었는지 모르는 알림(null)으로 낸다
		out.set(rel, `${out.get(rel) ?? ''}!${codeOf(error)}`);
		keepBelow(rel);
		problems.push({ path: rel === '' ? '.' : rel, error });
	};
	const visit = (rel: string, depth: number): void => {
		const listed = rel === '' && only ? [only] : attempt(() => readdirSync(rel === '' ? root : join(root, rel)).sort());
		if (listed === GONE) return;
		if (isUnreadable(listed)) {
			unreadable(rel, listed.unreadable);
			return;
		}
		for (const name of listed) {
			const child = rel === '' ? name : `${rel}/${name}`;
			const path = join(root, child);
			const found = attempt(() => lstatSync(path));
			if (found === GONE) continue;
			if (isUnreadable(found)) {
				unreadable(child, found.unreadable);
				continue;
			}
			let link = '';
			let pointed = '';
			// 세대에 드는 링크의 대상. 한 번만 읽어 서명과 따라 들어가기에 함께 쓴다. 세대에 들지 않는 링크의 대상은 읽지 않는다
			let target: Stats | null = null;
			if (found.isSymbolicLink()) {
				const text = attempt(() => readlinkSync(path));
				if (text === GONE) continue;
				if (isUnreadable(text)) {
					unreadable(child, text.unreadable);
					continue;
				}
				link = text;
				if (tracked(child) && child !== 'themes') {
					if (depth > 0) links.set(child, null);
					const resolved = attempt(() => {
						// 장면·테마 내부에서는 빌더가 사본으로 가져올 수 있는 대상만 본다.
						if (depth > 0) {
							const target = targetOf(root, base, child);
							if (target === null) return GONE;
							links.set(child, target);
							link += '\0' + target;
						}
						return statSync(path);
					});
					if (isUnreadable(resolved) && codeOf(resolved.unreadable) !== 'ELOOP') {
						// 대상을 읽지 못하면 그 오류를 서명에 적고 알린다
						pointed = `>!${codeOf(resolved.unreadable)}`;
						problems.push({ path: child, error: resolved.unreadable });
					} else if (resolved !== GONE && !isUnreadable(resolved)) {
						target = resolved;
						// 파일을 가리키면 대상 파일도 본다. 빌드는 링크를 따라 그 파일을 읽는다(package.json 이 다른 곳의 파일을 가리켜도)
						if (resolved.isFile()) pointed = `>${resolved.size}:${resolved.mtimeMs}:${resolved.ctimeMs}:${resolved.ino}`;
						if (child === 'scenes' && resolved.isDirectory()) pointed = `>d:${resolved.dev}:${resolved.ino}:${resolved.birthtimeMs}`;
					}
					// 대상이 없거나 링크가 돌면 링크 자체만 본다
				}
			}
			// 폴더는 inode 와 ctime 을 본다. 폴더를 옮겼다 되돌려 놓으면 ctime 이 바뀐다. 안의 항목이 생기거나 사라져도 바뀌므로
			// 장면 폴더에 숨김 파일이 생겨도 다시 빌드한다(같은 세대 id 를 다시 쓴다). 옮긴 것과 가리지 않고 빠뜨리지 않는 쪽을 고른다
			out.set(
				child,
				found.isDirectory()
					? `d:${found.dev}:${found.ino}:${found.birthtimeMs}:${found.ctimeMs}`
					: `${kindOf(found)}:${found.size}:${found.mtimeMs}:${found.ctimeMs}:${found.ino}:${link}${pointed}`
			);
			if (isSkippedDir(name)) continue;
			// 뿌리 바로 아래에서는 세대에 드는 폴더에만 들어간다
			if (depth === 0 && !tracked(child)) continue;
			if (found.isDirectory()) visit(child, depth + 1);
			else if (child === 'scenes' && found.isSymbolicLink()) {
				// 세대에 드는 폴더 자체가 링크면(scenes → 다른 폴더) 한 번 따라간다. 그 아래의 폴더 링크는 따라가지 않는다.
				// 대상을 읽지 못했으면(서명에 이미 적었다) 그 아래는 앞 훑기를 그대로 둔다
				if (target?.isDirectory() === true) visit(child, depth + 1);
				else if (pointed.startsWith('>!')) keepBelow(child);
			}
		}
	};
	visit('', 0);
	return { entries: out, problems, links };
}

/** 읽기에 성공한 실제 폴더의 서명에서 마지막 ctime 만 뺀다. */
function directoryId(stamp: string | undefined) {
	return stamp?.startsWith('d:') && !stamp.includes('!') ? stamp.slice(0, stamp.lastIndexOf(':')) : null;
}

/** 뿌리 교체와 원인을 모르는 시각 변경은 알리고, 바로 아래 이름의 생성·삭제는 그 이름으로만 알린다. */
function changedPaths(previous: ReadonlyMap<string, string>, next: ReadonlyMap<string, string>): string[] {
	const changed = [...new Set([...previous.keys(), ...next.keys()])].filter((key) => previous.get(key) !== next.get(key)).sort();
	const parents = new Set<string>();
	for (const name of changed) {
		if (previous.has(name) === next.has(name)) continue;
		const at = name.lastIndexOf('/');
		if (at < 0) continue;
		const parent = name.slice(0, at);
		const child = name.slice(at + 1);
		// 공유 테마 폴더의 ctime까지 알리면 형제 파일을 가리키는 다른 테마에도 전해진다.
		// 편집 문서(theme.json)도 문서 자체만 알려야 빌드 대상에서 빠진다.
		if ((parent === 'scenes' || parent === 'themes' || parent.startsWith('themes/')) && !isSkippedDir(child)) {
			const before = directoryId(previous.get(parent));
			if (before && before === directoryId(next.get(parent))) parents.add(parent);
		}
	}
	return changed.filter((name) => !parents.has(name));
}

/**
 * root 아래의 변화마다 report 를 부른다. path 는 root 기준의 상대 경로이고, 무엇이 바뀌었는지 모르는 알림은 null 이다.
 * 운영체제의 감시가 멈추거나 훑기가 실패하면 fail 을 부른다.
 * 훑어 견주는 감시는 훑기 한 번을 마칠 때마다(그 훑기에서 찾은 변화의 report 를 모두 부른 뒤) scanned 를 부른다. 변화가
 * 없던 훑기도 부른다. 운영체제의 감시는 부르지 않는다.
 */
export function watchTree(
	root: string,
	base: 'hub-src' | 'content',
	mode: WatchMode,
	notify: (path: string | null) => void,
	fail: (error: unknown) => void,
	scanned: () => void = () => {},
	pinned?: () => ReadonlyMap<string, string> | undefined
): GenerationTree {
	let closed = false;
	const report = (paths: readonly (string | null)[]) => {
		// 한 번의 훑기나 한 알림 안에서만 합친다. 바로 다음 저장은 같은 이름이어도 새 알림이다.
		const aliases = themeLinks(root, base, pinned?.());
		const names = new Set(paths);
		for (const path of paths) for (const alias of aliases(path)) names.add(alias);
		for (const name of names) if (!closed) notify(name);
	};
	const tree = mode === 'native' ? nativeTree(root, base, report, fail, scanned) : pollTree(root, base, report, fail, scanned);
	return { checkpoint: tree.checkpoint, close() { closed = true; tree.close(); }, scan: () => tree.scan?.() };
}

/** 각 주기의 차이를 한 묶음으로 알리고, 변경 여부와 관계없이 훑기가 끝났음을 알린다. */
function pollTree(
	root: string,
	base: 'hub-src' | 'content',
	report: (paths: readonly (string | null)[]) => void,
	fail: (error: unknown) => void,
	scanned: () => void
): GenerationTree {
	let closed = false;
	// 알린 문제. 같은 문제는 풀릴 때까지 다시 알리지 않는다
	let reported = new Set<string>();
	const notify = (problems: readonly Problem[]): void => {
		const now = new Set<string>();
		for (const problem of problems) {
			const key = `${problem.path}:${codeOf(problem.error)}`;
			if (now.has(key)) continue;
			now.add(key);
			if (!reported.has(key)) fail(new Error(`훑지 못한 항목: ${problem.path} (${codeOf(problem.error)})`, { cause: problem.error }));
		}
		reported = now;
	};
	const first = snapshotOf(root, base, new Map());
	let previous = first.entries;
	notify(first.problems);
	const scan = () => {
		if (closed) return;
		const next = snapshotOf(root, base, previous);
		const changed = changedPaths(previous, next.entries);
		previous = next.entries;
		notify(next.problems);
		// 빈 경로는 뿌리의 상태다. 무엇이 바뀌었는지 모르므로 null 로 알려 빌드한다.
		if (!closed && changed.length) report(changed.map((path) => path === '' ? null : path));
		if (!closed) scanned();
	};
	const timer = setInterval(scan, POLL_MS);
	// 감시가 프로세스를 붙들지 않는다(서버는 듣는 소켓이 붙든다)
	timer.unref();
	return {
		checkpoint() {
			const next = snapshotOf(root, base, previous);
			previous = next.entries;
			notify(next.problems);
		},
		scan,
		close: () => {
			closed = true;
			clearInterval(timer);
		}
	};
}

/** 재귀 감시 밖의 중간 링크는 이미 발견한 링크의 최종 대상만 대조한다. 안정된 폴더를 다시 열지 않는다. */
function nativeTree(
	root: string,
	base: 'hub-src' | 'content',
	send: (paths: readonly (string | null)[]) => void,
	fail: (error: unknown) => void,
	scanned: () => void
): GenerationTree {
	let closed = false;
	let primary: FSWatcher | undefined;
	let scenes: FSWatcher | undefined;
	let timer: ReturnType<typeof setInterval> | undefined;
	let fallback: GenerationTree | undefined;
	let identity: string | undefined;
	let firstScenes: Map<string, string> | undefined;
	let firstThemes: Map<string, string> | undefined;
	const pending = new Set<string | null>();
	const targets = {
		scenes: new Map<string, string | null>(),
		themes: new Map<string, string | null>()
	};
	const files = base === 'content' ? ContentPackageFile.WATCHED : [];
	const stamps = new Map<string, string>();
	// 반영한 파일의 알림은 뿌리와 링크 대상에서 뒤늦게 함께 올 수 있다. 묶음마다 한 번만 훑고
	// 실제 입력이 달라졌을 때 그 경로를 테마 별칭까지 전달한다.
	let baseline: Map<string, string> | undefined;
	let recheck: ReturnType<typeof setImmediate> | undefined;
	const report = (path: string | null) => {
		if (!baseline || (path && !TrackedPath.parse(base, path))) return pending.add(path);
		recheck ??= setImmediate(() => {
			recheck = undefined;
			if (!baseline) return;
			const next = snapshotOf(root, base, baseline);
			const changed = changedPaths(baseline, next.entries).filter((name) => !name || TrackedPath.parse(base, name));
			if (!changed.length && !next.problems.length) return;
			baseline = undefined;
			send(next.problems.length ? [null] : changed.map((name) => name || null));
		});
	};
	const stop = () => {
		clearImmediate(recheck);
		baseline = undefined;
		clearInterval(timer);
		primary?.close();
		scenes?.close();
		primary = scenes = undefined;
		firstScenes = firstThemes = undefined;
	};

	/** 첫 설치 실패 때도 호출자가 큐를 준비한 뒤 놓쳤을 수 있는 변화를 한 번 대조한다. */
	const recover = (error: unknown) => {
		if (closed || fallback) return;
		stop();
		fallback = pollTree(root, base, send, fail, scanned);
		fail(error);
		queueMicrotask(() => { if (!closed) send([null]); });
	};

	/** 설치할 때와 첫 대조 때, 폴더가 통째로 들어올 때 링크 목록을 갱신한다. */
	const collect = (area: 'scenes' | 'themes', previous = new Map<string, string>()) => {
		const snapshot = snapshotOf(root, base, previous, area);
		targets[area] = snapshot.links;
		return snapshot.entries;
	};

	/** 뿌리 밖 중간 링크의 삭제·교체도 실제 사용 경로의 변화다. 끊긴 링크는 복구될 때까지 기억한다. */
	const checkLinks = (area: 'scenes' | 'themes') => {
		const links = targets[area];
		if (!links.size) return;
		if (area === 'themes' && !lstatSync(join(root, area), { throwIfNoEntry: false })?.isDirectory()) {
			links.clear();
			report(area);
			return;
		}
		for (const [name, before] of links) {
			const item = attempt(() => lstatSync(join(root, name)));
			if (item === GONE || (!isUnreadable(item) && !item.isSymbolicLink())) {
				links.delete(name);
				report(name);
				continue;
			}
			const resolved = attempt(() => targetOf(root, base, name));
			const current = typeof resolved === 'string' ? resolved : null;
			if (before === current) continue;
			links.set(name, current);
			report(name);
		}
	};

	/** 새 파일 링크와 새로 들어온 폴더의 링크도 다음 주기부터 대조한다. */
	const received = (path: string | null) => {
		if (path && TrackedPath.parse(base, path)) {
			const name = path.replaceAll('\\', '/');
			const area = name.split('/')[0];
			if (area === 'themes' || area === 'scenes') {
				const item = attempt(() => lstatSync(join(root, name)));
				if (area === name || (item !== GONE && !isUnreadable(item) && item.isDirectory())) {
					const before = targets[area];
					collect(area);
					for (const [alias, target] of before) if (targets[area].get(alias) !== target) report(alias);
				} else {
					if (item !== GONE && !isUnreadable(item) && item.isSymbolicLink()) targets[area].set(name, null);
					else targets[area].delete(name);
					checkLinks(area);
				}
			}
		}
		report(path);
	};

	// macOS에서 감시를 건 직후의 저장은 콜백이 아예 오지 않을 수 있다. 설치 때와 한 번만 견준다.
	const compareFirst = (area: 'scenes' | 'themes', first: Map<string, string>, event?: string | null) => {
		const next = collect(area, first);
		const received = event?.replaceAll('\\', '/');
		for (const name of changedPaths(first, next)) if (!closed && name !== received) report(name);
	};

	/** 링크를 바꾸지 않고 대상만 옮기거나 같은 이름에 새 폴더를 넣어도 감시를 갈아 끼운다. */
	const check = (initial = false, event?: string | null) => {
		if (closed || fallback) return;
		try {
			const path = join(root, 'scenes');
			const link = lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink();
			const info = link ? statSync(path, { throwIfNoEntry: false }) : undefined;
			const target = info?.isDirectory() ? realpathSync.native(path) : undefined;
			const key = !link ? undefined : info && target ? `${info.dev}:${info.ino}:${info.birthtimeMs}:${target}` : 'missing';
			if (initial || key !== identity) {
				identity = key;
				scenes?.close();
				scenes = undefined;
				firstScenes = undefined;
				if (target) {
					const handle = watch(target, { recursive: true, persistent: false }, (_event, name) => {
						if (scenes !== handle) return;
						dispatch(name && name !== '.' ? 'scenes/' + name : 'scenes');
					});
					scenes = handle;
					handle.on('error', (error) => { if (scenes === handle) recover(error); });
				}
				firstScenes = collect('scenes');
				if (!initial && event !== 'scenes') report('scenes');
			} else if (firstScenes) {
				compareFirst('scenes', firstScenes, event);
				firstScenes = undefined;
			} else if (event === undefined) checkLinks('scenes');
			// 첫 알림이 다른 변경만 담아도 누락된 테마 경로를 함께 알린다. 알림이 없으면 첫 주기에 확인한다.
			if (initial) firstThemes = collect('themes');
			else if (firstThemes) {
				compareFirst('themes', firstThemes, event);
				firstThemes = undefined;
			} else if (event === undefined) checkLinks('themes');
			// 내용의 두 패키지 파일도 바깥 파일을 가리킬 수 있다. 그 상위 폴더에는 감시를 걸지 않는다.
			for (const { name } of files) {
				const file = join(root, name);
				const linked = lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink();
				const s = linked ? statSync(file, { throwIfNoEntry: false, bigint: true }) : undefined;
				const stamp = s ? `${s.dev}:${s.ino}:${s.size}:${s.mtimeNs}:${s.ctimeNs}` : '';
				if (!closed && !initial && event !== name && stamps.get(name) !== stamp) report(name);
				stamps.set(name, stamp);
			}
		} catch (error) {
			recover(error);
		}
	};
	/** 한 번 받은 파일 이름과 그때 함께 발견한 링크 변화를 같이 전한다. */
	const dispatch = (name?: string | null) => {
		if (closed || fallback) return;
		try {
			if (firstThemes || !name || name === 'scenes' || files.some((file) => file.name === name)) check(false, name);
			if (!closed && !fallback && name !== undefined) received(name);
			if (!closed && !fallback && pending.size) send([...pending]);
		} catch (error) {
			recover(error);
		} finally {
			pending.clear();
		}
	};
	try {
		primary = watch(root, { recursive: true, persistent: false }, (_event, name) => {
			dispatch(name);
		});
		primary.on('error', recover);
		timer = setInterval(dispatch, POLL_MS);
		timer.unref();
		check(true);
	} catch (error) {
		recover(error);
	}
	return {
		scan: () => fallback?.scan?.(),
		checkpoint() {
			if (closed) return;
			// 반영 중 장면 뿌리의 링크가 바뀌어도 새 대상에 감시를 건 뒤 기준을 잡는다.
			check(true);
			if (fallback) fallback.checkpoint();
			else baseline = snapshotOf(root, base, new Map()).entries;
		},
		close() {
			closed = true;
			stop();
			fallback?.close();
		}
	};
}
