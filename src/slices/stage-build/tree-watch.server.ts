import { lstatSync, readdirSync, readlinkSync, realpathSync, statSync, watch, type FSWatcher, type Stats } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { ContentPackageFile, TrackedPath } from './generation.values.ts';
import { themeLinks } from './theme-links-watch.server.ts';

// 감시를 건 폴더(허브의 src/, 내용 뿌리) 아래의 변화를 그 폴더 기준의 상대 경로로 알린다.
//
// macOS(FSEvents)와 Windows 는 운영체제의 재귀 감시를 쓴다. Linux 의 Node 는 재귀 감시를 파일마다 따라가는 식으로 흉내
// 내는데, 이름을 바꿔 덮어쓴 파일은 그 뒤로 놓친다(Node 26.5.0 에서 두 번째 이름 바꾸기 저장과 그 뒤의 제자리 쓰기를 알리지
// 않았다). 폴더마다 감시를 거는 길은 폴더를 바꿔 넣거나(inode 를 다시 쓰기도 한다) 링크가 같은 폴더를 가리킬 때 놓쳤다.
// 그래서 그 밖의 기기에서는 알림을 믿지 않고 POLL_MS 마다 세대에 드는 경로를 훑어 견준다.
// - 뿌리 바로 아래의 항목은 모두 본다(세대에 들지 않는 것은 감시가 가린다). 그 안으로는 세대에 드는 폴더(scenes, themes)만
//   들어간다. 그 아래에서는 node_modules 와 . 으로 시작하는 폴더 안에 들어가지 않는다.
// - 항목마다 종류, 크기, 바뀐 시각(mtime, ctime), inode, 링크면 그 대상 글을 견준다(폴더는 inode 와 ctime). 세대에 드는 링크가
//   파일을 가리키면 대상 파일의 크기·시각·inode 도 견준다(빌드는 링크를 따라 읽는다). 폴더로 가는 링크는 따라 들어가지 않고
//   링크 자체를 본다(링크가 가리키는 뿌리 안의 폴더는 제 경로로 훑는다). 장면 뿌리 자체가 링크면 한 번 따라간다.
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
): { entries: Map<string, string>; problems: Problem[] } {
	const out = new Map<string, string>();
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
					const resolved = attempt(() => {
						// 장면·테마 내부에서는 빌더가 사본으로 가져올 수 있는 대상만 본다.
						if (depth > 0) {
							const top = child.split('/')[0];
							const target = relative(realpathSync(join(root, top)), realpathSync(path));
							if (isAbsolute(target) || target === '..' || target.startsWith('..' + sep) ||
								!tracked(join(top, target))) return GONE;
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
	return { entries: out, problems };
}

/** 읽기에 성공한 실제 폴더의 서명에서 마지막 ctime 만 뺀다. */
function directoryId(stamp: string | undefined) {
	return stamp?.startsWith('d:') && !stamp.includes('!') ? stamp.slice(0, stamp.lastIndexOf(':')) : null;
}

/** 두 훑기 사이에 서명이 달라진 경로 */
function changedPaths(previous: ReadonlyMap<string, string>, next: ReadonlyMap<string, string>): string[] {
	const changed = [...new Set([...previous.keys(), ...next.keys()])].filter((key) => previous.get(key) !== next.get(key)).sort();
	// 같은 뿌리에 장면 폴더가 생기거나 사라지면 그 이름으로 알린다. 함께 바뀐 뿌리의 ctime 으로
	// 모든 덱을 거두지 않는다. 뿌리 자체의 교체·읽기 오류·이름을 모르는 변화는 그대로 알린다.
	const before = directoryId(previous.get('scenes'));
	if (before && before === directoryId(next.get('scenes')) && changed.some((name) => {
		const [top, child, rest] = name.split('/');
		return top === 'scenes' && child && rest === undefined && !isSkippedDir(child) && previous.has(name) !== next.has(name);
	})) {
		return changed.filter((name) => name !== 'scenes');
	}
	return changed;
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
	scanned: () => void = () => {}
): GenerationTree {
	const aliases = themeLinks(root, base);
	let closed = false;
	const report = (path: string | null) => {
		notify(path);
		for (const alias of aliases(path)) if (!closed) notify(alias);
	};
	const tree = mode === 'native' ? nativeTree(root, base, report, fail, scanned) : pollTree(root, base, report, fail, scanned);
	return { checkpoint: tree.checkpoint, close() { closed = true; tree.close(); }, scan: () => tree.scan?.() };
}

function pollTree(
	root: string,
	base: 'hub-src' | 'content',
	report: (path: string | null) => void,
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
		for (const path of changed) {
			if (closed) return;
			// 빈 경로는 뿌리의 상태다(읽지 못하게 됐거나 다시 읽게 됐다). 무엇이 바뀌었는지 모르므로 null 로 알려 빌드한다
			report(path === '' ? null : path);
		}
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

/** 재귀 감시는 링크 밖으로 나가지 않는다. 장면 뿌리의 실제 폴더에도 걸고 논리 경로로 돌려준다. */
function nativeTree(
	root: string,
	base: 'hub-src' | 'content',
	notify: (path: string | null) => void,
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
	const files = base === 'content' ? ContentPackageFile.WATCHED : [];
	const stamps = new Map<string, string>();
	// 반영한 파일의 알림은 뿌리와 링크 대상에서 뒤늦게 함께 올 수 있다. 묶음마다 한 번만 훑고
	// 실제 입력이 달라졌을 때 그 경로를 테마 별칭까지 전달한다.
	let baseline: Map<string, string> | undefined;
	let pending: ReturnType<typeof setImmediate> | undefined;
	const report = (path: string | null) => {
		if (!baseline || (path && !TrackedPath.parse(base, path))) return notify(path);
		pending ??= setImmediate(() => {
			pending = undefined;
			if (!baseline) return;
			const next = snapshotOf(root, base, baseline);
			const changed = changedPaths(baseline, next.entries).filter((name) => !name || TrackedPath.parse(base, name));
			if (!changed.length && !next.problems.length) return;
			baseline = undefined;
			if (next.problems.length) notify(null);
			else for (const name of changed) if (!closed) notify(name || null);
		});
	};
	const stop = () => {
		clearImmediate(pending);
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
		fallback = pollTree(root, base, notify, fail, scanned);
		fail(error);
		queueMicrotask(() => { if (!closed) report(null); });
	};

	// macOS에서 감시를 건 직후의 저장은 콜백이 아예 오지 않을 수 있다. 설치 때와 한 번만 견준다.
	const compareFirst = (area: 'scenes' | 'themes', first: Map<string, string>, event?: string | null) => {
		const next = snapshotOf(root, base, first, area);
		const received = event?.replaceAll('\\', '/');
		for (const name of changedPaths(first, next.entries)) if (!closed && name !== received) report(name);
	};

	/** 링크를 바꾸지 않고 대상만 옮기거나 같은 이름에 새 폴더를 넣어도 감시를 갈아 끼운다. */
	const check = (initial = false, event?: string | null) => {
		if (closed || fallback) return;
		try {
			const path = join(root, 'scenes');
			const link = lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink();
			const info = link ? statSync(path, { throwIfNoEntry: false }) : undefined;
			const target = info?.isDirectory() ? realpathSync(path) : undefined;
			const key = !link ? undefined : info && target ? `${info.dev}:${info.ino}:${info.birthtimeMs}:${target}` : 'missing';
			if (key !== identity) {
				identity = key;
				scenes?.close();
				scenes = undefined;
				firstScenes = undefined;
				if (target) {
					const handle = watch(target, { recursive: true, persistent: false }, (_event, name) => {
						if (scenes !== handle) return;
						report(name && name !== '.' ? 'scenes/' + name : 'scenes');
					});
					scenes = handle;
					handle.on('error', (error) => { if (scenes === handle) recover(error); });
					firstScenes = snapshotOf(root, base, new Map(), 'scenes').entries;
				}
				if (!initial && event !== 'scenes') report('scenes');
			} else if (firstScenes && event === undefined) {
				compareFirst('scenes', firstScenes);
				firstScenes = undefined;
			}
			// 첫 알림이 다른 변경만 담아도 누락된 테마 경로를 함께 알린다. 알림이 없으면 첫 주기에 확인한다.
			if (initial) firstThemes = snapshotOf(root, base, new Map(), 'themes').entries;
			else if (firstThemes) {
				compareFirst('themes', firstThemes, event);
				firstThemes = undefined;
			}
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
	try {
		primary = watch(root, { recursive: true, persistent: false }, (_event, name) => {
			// 링크 교체를 알린 직후의 저장도 새 감시로 받는다.
			if (firstThemes || !name || name === 'scenes' || files.some((file) => file.name === name)) check(false, name);
			if (!closed && !fallback) report(name);
		});
		primary.on('error', recover);
		timer = setInterval(check, POLL_MS);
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
