import { lstatSync, readdirSync, readlinkSync, statSync, watch, type Stats } from 'node:fs';
import { join } from 'node:path';
import { TrackedPath } from './generation.values.ts';

// 감시를 건 폴더(허브의 src/, 내용 뿌리) 아래의 변화를 그 폴더 기준의 상대 경로로 알린다.
//
// macOS(FSEvents)와 Windows 는 운영체제의 재귀 감시를 쓴다. Linux 의 Node 는 재귀 감시를 파일마다 따라가는 식으로 흉내
// 내는데, 이름을 바꿔 덮어쓴 파일은 그 뒤로 놓친다(Node 26.5.0 에서 두 번째 이름 바꾸기 저장과 그 뒤의 제자리 쓰기를 알리지
// 않았다). 폴더마다 감시를 거는 길은 폴더를 바꿔 넣거나(inode 를 다시 쓰기도 한다) 링크가 같은 폴더를 가리킬 때 놓쳤다.
// 그래서 그 밖의 기기에서는 알림을 믿지 않고 POLL_MS 마다 세대에 드는 경로를 훑어 견준다.
// - 뿌리 바로 아래의 항목은 모두 본다(세대에 들지 않는 것은 감시가 가린다). 그 안으로는 세대에 드는 폴더(scenes, themes)만
//   들어간다. 그 아래에서는 node_modules 와 . 으로 시작하는 폴더 안에 들어가지 않는다.
// - 항목마다 종류, 크기, 바뀐 시각(mtime, ctime), inode, 링크면 그 대상 글을 견준다(폴더는 종류와 inode). 폴더로 가는 링크는 따라 들어가지 않고
//   링크 자체를 본다(링크가 가리키는 뿌리 안의 폴더는 제 경로로 훑는다). 세대에 드는 폴더 자체가 링크면 한 번 따라간다.
// - 첫 훑기는 감시를 만들 때 바로 한다. 그래서 그 뒤의 변화는 첫 빌드가 읽은 뒤에 생겼어도 다음 훑기가 찾는다.

/** 운영체제의 재귀 감시(native)와 훑어 견주기(poll). 시험이 고를 수 있다 */
export type WatchMode = 'native' | 'poll';

/** 이 기기에서 쓰는 감시 */
export const DEFAULT_WATCH_MODE: WatchMode = process.platform === 'darwin' || process.platform === 'win32' ? 'native' : 'poll';

/** 훑는 사이 */
const POLL_MS = 250;

export type TreeWatch = { close(): void };

const isSkippedDir = (name: string): boolean => name.startsWith('.') || name === 'node_modules';

const kindOf = (s: Stats): string => (s.isSymbolicLink() ? 'l' : s.isDirectory() ? 'd' : 'f');

/** 읽지 못하면 null */
const lstatOrNull = (path: string): Stats | null => {
	try {
		return lstatSync(path);
	} catch {
		return null;
	}
};
const statOrNull = (path: string): Stats | null => {
	try {
		return statSync(path);
	} catch {
		return null;
	}
};
const readlinkOrNull = (path: string): string | null => {
	try {
		return readlinkSync(path);
	} catch {
		return null;
	}
};
const namesOf = (dir: string): string[] => {
	try {
		return readdirSync(dir).sort();
	} catch {
		return [];
	}
};

/** 상대 경로 → 그 항목의 서명. 읽다 사라진 항목은 빼고, 뿌리를 읽지 못하면 빈 표다 */
function snapshotOf(root: string, base: 'hub-src' | 'content'): Map<string, string> {
	const out = new Map<string, string>();
	const visit = (rel: string, depth: number): void => {
		for (const name of namesOf(rel === '' ? root : join(root, rel))) {
			const child = rel === '' ? name : `${rel}/${name}`;
			const path = join(root, child);
			const found = lstatOrNull(path);
			if (found === null) continue;
			const link = found.isSymbolicLink() ? readlinkOrNull(path) : '';
			if (link === null) continue;
			// 폴더는 있는지와 inode 만 본다. 폴더의 시각은 그 안의 항목이 바뀔 때도 바뀌는데(node_modules 를 만들었다 지우는 일도),
			// 그 안의 항목은 따로 견준다
			out.set(
				child,
				found.isDirectory() ? `d:${found.ino}` : `${kindOf(found)}:${found.size}:${found.mtimeMs}:${found.ctimeMs}:${found.ino}:${link}`
			);
			if (isSkippedDir(name)) continue;
			// 뿌리 바로 아래에서는 세대에 드는 폴더에만 들어간다
			if (depth === 0 && TrackedPath.parse(base, name) === null) continue;
			// 세대에 드는 폴더 자체가 링크면(scenes → 다른 폴더) 한 번 따라간다. 그 아래의 폴더 링크는 따라가지 않는다
			const enter = found.isDirectory() || (depth === 0 && found.isSymbolicLink() && statOrNull(path)?.isDirectory() === true);
			if (enter) visit(child, depth + 1);
		}
	};
	visit('', 0);
	return out;
}

/**
 * root 아래의 변화마다 report 를 부른다. path 는 root 기준의 상대 경로이고, 무엇이 바뀌었는지 모르는 알림은 null 이다.
 * 운영체제의 감시가 멈추거나 훑기가 실패하면 fail 을 부른다.
 */
export function watchTree(
	root: string,
	base: 'hub-src' | 'content',
	mode: WatchMode,
	report: (path: string | null) => void,
	fail: (error: unknown) => void
): TreeWatch {
	if (mode === 'native') {
		const watcher = watch(root, { recursive: true }, (_event, name) => report(name));
		watcher.on('error', fail);
		return { close: () => watcher.close() };
	}

	let closed = false;
	let previous = snapshotOf(root, base);
	const timer = setInterval(() => {
		if (closed) return;
		let next: Map<string, string>;
		try {
			next = snapshotOf(root, base);
		} catch (error) {
			fail(error);
			return;
		}
		const keys = [...new Set([...previous.keys(), ...next.keys()])].sort();
		const changed = keys.filter((key) => previous.get(key) !== next.get(key));
		previous = next;
		for (const path of changed) {
			if (closed) return;
			report(path);
		}
	}, POLL_MS);
	// 감시가 프로세스를 붙들지 않는다(서버는 듣는 소켓이 붙든다)
	timer.unref();
	return {
		close: () => {
			closed = true;
			clearInterval(timer);
		}
	};
}
