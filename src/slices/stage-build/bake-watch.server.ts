/** 세대 감시와 별도로 덱·매체 입력의 변경을 알린다. 어떤 덱이 그 매체를 쓰는지는 호출부가 안다. */
import { createHash } from 'node:crypto';
import {
	closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readFileSync, statSync, watch, type FSWatcher
} from 'node:fs';
import { join } from 'node:path';
import { objectStamp, present, realPath, stamp } from './bake-stamp.server.ts';
import { DEFAULT_WATCH_MODE, type TreeWatch, type WatchMode } from './tree-watch.server.ts';

/** 관계 파일의 변경은 원본 해시로 알린다. 어느 파일인지 알 수 없을 때만 전체 대조를 청한다. */
export type BakeChangeJson = { kind: 'deck'; id: string } | { kind: 'media'; hash: string } | { kind: 'rescan' };

/** objectHomes는 기기·내용·예제 각각의 objects 폴더다. 상위 git 폴더에는 감시를 걸지 않는다. */
type Options = {
	contentRoot: string;
	objectHomes: readonly string[];
	watchMode?: WatchMode | undefined;
	onChange(change: BakeChangeJson): void;
	onError?(error: unknown): void;
};

const POLL_MS = 250;
/** 한 번 훑는 데 든 시간의 몇 배를 쉴지. 매체가 많은 곳에서는 뿌리마다 이벤트 루프의 2%까지만 쓴다 */
const REST = 49;
// Linux에서 native를 골라도 폴더 바로 아래만 감시하고, 재귀 감시가 놓치는 덮어쓰기는 훑기로 찾는다.
const RECURSIVE = DEFAULT_WATCH_MODE === 'native';
const HASH = /^[0-9a-f]{64}$/;
const GROUPS = {
	decks: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
	meta: /^[0-9a-f]{2}$/,
	objects: /^[0-9a-f]{2}$/,
	derived: HASH,
	library: /^[^.]/
};
/**
 * 재귀 감시가 살아 있어도 알림이 빠진 변화를 찾으려고 전체를 한 바퀴 대조하는 간격(눈금의 수). 덱은 1초, 매체와 라이브러리는 30초다.
 * 매체가 많으면 한꺼번에 대조하는 동안 이벤트 루프가 막히므로 눈금마다 나눠 본다
 */
const ROUND_TICKS = { decks: 4, meta: 120, objects: 120, derived: 120, library: 120 };
/** 뿌리 아래 한 층만 열어 그 안의 입력 파일만 본다. */
type Area = keyof typeof GROUPS;
/** 덱 id 또는 해시 → 파일의 서명. 같은 원본의 관계 파일들은 함께 견준다. */
type Snapshot = Map<string, string>;
type InputWatch = TreeWatch & { flush(): void };

/** 매체는 소문자 해시로 조회한다. 대문자 이름도 그 경로로 실제로 읽힐 때만 아래 대조에 잡힌다. */
const lookupGroup = (area: Area, name: string) => area === 'decks' || area === 'library' ? name : name.toLowerCase();

/** 대상이 아직 없는 링크도 다음 훑기에서 다시 볼 수 있게 링크 자체를 확인한다. */
const linked = (path: string) => present(() => lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink());

/** 폴더는 교체만 본다. 옆 파일을 쓰면 바뀌는 폴더 시각을 넣지 않는다. */
function identity(path: string): string | undefined {
	const dir = present(() => statSync(path, { bigint: true, throwIfNoEntry: false }));
	if (dir?.isDirectory()) return `${dir.dev}:${dir.ino}:${dir.birthtimeNs}`;
}

/** 목록 요청이 감시의 첫 알림보다 먼저 왔는지 가린다. */
export const deckStamp = (root: string, id: string) => stamp(join(root, 'decks', id, 'deck.json'));

/** 덱 id → 알릴 때 디스크에 있던 덱 파일의 태그. 저장 주소의 ETag와 같은 값이고, 파일이 없으면 null이다. */
export type DeckTagsJson = Record<string, string | null>;

/** 저장할 수 있는 덱보다 훨씬 크다. 이보다 큰 파일은 알림을 보내며 읽지 않는다. */
const TAGGED_BYTES = 8 * 1024 * 1024;

/**
 * 저장이 받아들이는 꼴의 보통 파일일 때만 태그를 낸다. 실행 권한이 붙었거나 링크나 파이프로 바뀐 덱은 원문이 같아도 쓰기를 잠그므로, 태그만
 * 보고 그대로라고 여기지 않게 모른다(undefined)고 답한다. 파이프를 열어도 기다리지 않는다.
 */
function deckTag(root: string, id: string): string | null | undefined {
	const folder = join(root, 'decks', id);
	try {
		if (!lstatSync(folder).isDirectory()) return undefined;
		const fd = openSync(join(folder, 'deck.json'), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
		try {
			const stat = fstatSync(fd);
			if (!stat.isFile() || stat.nlink !== 1 || stat.mode & 0o100 || stat.size > TAGGED_BYTES) return undefined;
			return '"' + createHash('sha256').update(readFileSync(fd)).digest('hex') + '"';
		} finally {
			closeSync(fd);
		}
	} catch (error) {
		return error instanceof Error && 'code' in error && error.code === 'ENOENT' ? null : undefined;
	}
}

/**
 * 바뀐 덱의 알림에 싣는다. 읽은 뒤의 변경은 감시가 따로 알리므로, 받은 쪽은 자기가 확인한 태그와 같으면 그 덱을 다시 읽지 않아도 된다.
 * 무엇이 바뀌었는지 모르거나(null) 한 덱이라도 태그를 낼 수 없으면 싣지 않는다.
 */
export function deckTags(root: string, ids: Iterable<string> | null): { tags?: DeckTagsJson } {
	const tags: DeckTagsJson = {};
	for (const id of ids ?? []) {
		const tag = deckTag(root, id);
		if (tag === undefined) return {};
		tags[id] = tag;
	}
	return ids ? { tags } : {};
}

/** 덱 하나, 원본 하나의 관계 목록 또는 앞 두 글자가 같은 매체들만 읽는다. */
function snapshot(
	area: Area, root: string, group: string, problem: (error: unknown) => void, links?: Map<string, string>
): Snapshot {
	const folder = join(root, group);
	const out: Snapshot = new Map();
	if (area === 'decks') {
		// deck.json이 없어진 뒤에도 폴더가 남아 있으면 목록에는 읽지 못한 덱으로 남는다.
		// 같은 덱을 가리키는 링크로 바뀌면 원문은 그대로여도 쓰기가 잠긴다.
		const file = join(folder, 'deck.json');
		const dir = identity(folder);
		if (dir) out.set(group, `${linked(folder)}/${dir}/${linked(file)}/${stamp(file) ?? ''}`);
		return out;
	}
	if (area === 'library') {
		// 항목은 폴더마다, 까닭은 뿌리의 파일 하나에 있다. 항목의 그림은 보지 않는다.
		const names = group.endsWith('.json') ? [''] : (present(() => readdirSync(folder, { recursive: true, encoding: 'utf8' })) ?? []);
		const files = names.filter((name) => name === '' || name.endsWith('.json')).sort().map((name) => `${name}:${stamp(join(folder, name)) ?? ''}`);
		if (files.length) out.set(group, files.join('/'));
		return out;
	}
	const entries = present(() => readdirSync(folder, { withFileTypes: true })) ?? [];
	if (area === 'derived') {
		// 파생본 선택과 같이 일반 파일의 이름만 관계로 센다. 관계 파일 자체가 링크면 제외한다.
		const relations = entries
			.filter((entry) => entry.isFile())
			.map((entry) => entry.name)
			.filter((name) => /^[a-z][a-z0-9-]*\.v[1-9][0-9]{0,8}\.[0-9a-f]{64}\.json$/.test(name))
			.sort()
			.map((name) => `${name}:${stamp(join(folder, name)) ?? ''}`);
		if (relations.length) out.set(group, relations.join('/'));
		return out;
	}
	for (const entry of entries) {
		// 덱 id와 파생 관계는 목록에 적힌 이름을 쓰지만 본문과 메타는 해시로 경로를 짓는다.
		const name = entry.name.toLowerCase();
		const hash = name.slice(0, 64);
		if (!hash.startsWith(group) || !HASH.test(hash) || name !== (area === 'meta' ? `${hash}.json` : hash)) continue;
		try {
			const path = join(folder, name);
			if (links && (entry.name === name ? entry.isSymbolicLink() : linked(path))) links.set(hash, path);
			const value = area === 'objects' ? objectStamp(root, path) : stamp(path);
			if (value) out.set(hash, value);
		} catch (error) {
			// 같은 두 글자로 시작하는 다른 매체도 계속 읽는다.
			out.set(hash, '!');
			problem(error);
		}
	}
	return out;
}

/** 감시를 걸기 전에 없던 뿌리와 통째로 교체된 뿌리도 찾는다. 재귀 감시에서는 뿌리와 링크로 이은 입력을 눈금마다 보고, 나머지는 나눠서 대조한다. */
function watchArea(o: Omit<Options, 'objectHomes'>, area: Area, root: string): InputWatch {
	const groups = new Map<string, Snapshot>();
	// 폴더 링크와 덱은 한 묶음 전체(null), 일반 매체 폴더는 링크된 파일만 해시별로 기억한다.
	const linkedGroups = new Map<string, Map<string, string> | null>();
	let native = (o.watchMode ?? DEFAULT_WATCH_MODE) === 'native';
	let watcher: FSWatcher | undefined;
	let recheck = false;
	let directory: { path: string; id: string } | undefined;
	let closed = false;
	let failed = false;
	let initial = true;
	let checkpoint = false;

	/** 알림을 받는 쪽의 오류로 감시가 끊기지 않도록 한다. */
	const report = (change: BakeChangeJson): void => {
		if (closed) return;
		try {
			o.onChange(change);
		} catch (error) {
			console.error('자동 굽기 입력의 변경을 알리지 못했다', error);
		}
	};

	/** 한 번의 장애에 한 번만 알린다. 감시가 복구되면 다시 전체를 대조한다. */
	const fail = (error: unknown): void => {
		if (closed || failed) return;
		failed = true;
		// 첫 훑기의 오류도 호출부가 감시 손잡이를 받은 뒤에 알린다.
		queueMicrotask(() => {
			if (closed) return;
			try {
				if (o.onError) o.onError(error);
				else console.error('자동 굽기 감시 오류', area, error);
			} catch (failure) {
				console.error('자동 굽기 감시 오류를 알리지 못했다', failure);
			}
			report({ kind: 'rescan' });
		});
	};

	/** 사라진 파일도 전후 목록의 합집합에서 찾는다. */
	const refresh = (group: string, next: Snapshot): void => {
		const before = groups.get(group);
		if (next.size) groups.set(group, next);
		else groups.delete(group);
		if (initial) return;
		for (const key of new Set([...(before?.keys() ?? []), ...next.keys()])) {
			if (closed) return;
			if (before?.get(key) !== next.get(key)) {
				checkpoint = false;
				if (area === 'library') report({ kind: 'rescan' });
				else report(area === 'decks' ? { kind: 'deck', id: key } : { kind: 'media', hash: key });
			}
		}
	};

	/** 폴더 자체를 읽지 못하면 그 폴더의 이전 서명을 유지한다. */
	const inspect = (path: string, group: string, problem: (error: unknown) => void): void => {
		try {
			const folder = join(path, group);
			const recursive = watcher && RECURSIVE;
			const whole = recursive && (linked(folder) || (area === 'decks' && linked(join(folder, 'deck.json'))));
			const files = recursive && !whole && (area === 'meta' || area === 'objects') ? new Map<string, string>() : undefined;
			const next = snapshot(area, path, group, problem, files);
			if (whole) linkedGroups.set(group, null);
			else if (files?.size) linkedGroups.set(group, files);
			else linkedGroups.delete(group);
			refresh(group, next);
		} catch (error) {
			problem(error);
		}
	};

	/** 운영체제 감시를 잃으면 해당 뿌리만 훑기로 이어 간다. */
	const fallback = (error: unknown): void => {
		native = false;
		watcher?.close();
		watcher = undefined;
		fail(error);
	};

	/** 없는 뿌리를 기다리느라 상위 폴더에 재귀 감시를 걸지 않는다. */
	const attach = (target: string): void => {
		try {
			const handle = present(() => watch(target, { recursive: RECURSIVE, persistent: false }, (_event, path) => {
				if (closed || watcher !== handle) return;
				if (!path || path === '.') {
					// 이름이 없어도 앞서 대조한 입력과 같으면 뒤늦은 알림이다.
					if (!checkpoint) report({ kind: 'rescan' });
					scan(true);
					return;
				}
				const group = lookupGroup(area, path.split(/[/\\]/)[0]);
				if (GROUPS[area].test(group)) scan(false, group);
			}));
			// 경로 확인과 설치 사이 폴더가 사라졌다면 다음 눈금에 실제 경로부터 확인한다.
			if (!handle) return;
			watcher = handle;
			// macOS에서 감시를 걸자마자 쓴 파일은 첫 알림이 빠지기도 한다. 다음 눈금에 이 뿌리만 한 번 더 대조한다.
			recheck = true;
			handle.on('error', (error) => {
				if (watcher === handle) fallback(error);
			});
			handle.on('close', () => {
				if (watcher === handle) watcher = undefined;
			});
		} catch (error) {
			fallback(error);
		}
	};

	/** 링크 하나 때문에 앞 두 글자가 같은 모든 매체를 매번 훑지 않는다. */
	const checkLinks = (target: string) => {
		for (const [group, files] of linkedGroups) {
			if (closed) return;
			if (!files) {
				inspect(target, group, fail);
				continue;
			}
			const before = groups.get(group);
			for (const [hash, path] of files) {
				const value = area === 'objects' ? objectStamp(target, path) : stamp(path);
				if (value !== before?.get(hash)) {
					inspect(target, group, fail);
					break;
				}
			}
		}
	};

	/** 처음에는 알림 없이 기준을 잡는다. 한 폴더의 읽기 실패가 나머지 덱과 매체의 감시를 막지 않는다. */
	const scan = (force = false, changedGroup?: string): void => {
		if (closed) return;
		try {
			const recovering = failed;
			// 같은 폴더를 다른 경로로 옮겨 다시 연결해도 재귀 감시는 새 실제 경로에 건다.
			const path = realPath(root);
			const id = path && identity(path);
			const current = path && id ? { path, id } : undefined;
			if (current?.id !== directory?.id || current?.path !== directory?.path || (current && native && !watcher)) {
				watcher?.close();
				watcher = undefined;
				directory = current;
				if (native && current) attach(current.path);
			} else if (changedGroup && current) {
				inspect(current.path, changedGroup, fail);
				return;
			} else if (!force && !recovering && (!current || (watcher && RECURSIVE))) {
				if (current) checkLinks(current.path);
				return;
			}
			const names = current ? (present(() => readdirSync(current.path)) ?? []) : [];
			const listed = new Set(names.map((name) => lookupGroup(area, name)).filter((group) => GROUPS[area].test(group)));
			linkedGroups.clear();
			for (const group of groups.keys()) if (!listed.has(group)) refresh(group, new Map());
			let ok = true;
			/** 한 군데라도 못 읽으면 복구 알림을 미룬다. */
			const problem = (error: unknown): void => {
				ok = false;
				fail(error);
			};
			if (current) {
				for (const group of listed) {
					if (closed) return;
					inspect(current.path, group, problem);
				}
			}
			if (ok && recovering && !closed) {
				failed = false;
				report({ kind: 'rescan' });
			}
		} catch (error) {
			fail(error);
		}
	};
	let round: string[] = [];
	let share = 0;
	let ticks = 0;
	/** 재귀 감시의 알림이 빠진 변화를 찾는다. 서명이 달라진 것만 알리므로 뒤늦게 온 알림과 겹치지 않는다. */
	const sweep = (): void => {
		if (closed || !watcher || !RECURSIVE || !directory) return;
		const { path } = directory;
		try {
			if (ticks++ % ROUND_TICKS[area] === 0) {
				const listed = (present(() => readdirSync(path)) ?? []).map((name) => lookupGroup(area, name));
				// 이름이 사라진 묶음도 앞서 읽은 목록에서 찾는다.
				round = [...new Set([...groups.keys(), ...listed.filter((group) => GROUPS[area].test(group))])];
				share = Math.ceil(round.length / ROUND_TICKS[area]);
			}
			for (const group of round.splice(0, share)) inspect(path, group, fail);
		} catch (error) {
			fail(error);
		}
	};
	scan();
	initial = false;
	let idleUntil = 0;
	const timer = setInterval(() => {
		const from = performance.now();
		if (from < idleUntil) return;
		const force = recheck;
		recheck = false;
		scan(force);
		if (!force) sweep();
		const now = performance.now();
		if (!watcher || !RECURSIVE) idleUntil = now + (now - from) * REST;
	}, POLL_MS);
	timer.unref();
	return {
		flush() {
			scan(true);
			checkpoint = true;
		},
		close() {
			closed = true;
			clearInterval(timer);
			watcher?.close();
			watcher = undefined;
		}
	};
}

/** 작업 공간도 같은 덱 서명을 본다. 매체 감시와 자동 굽기는 라이브에서만 시작한다. */
export function watchDeckInputs(o: Omit<Options, 'objectHomes'>): InputWatch {
	return watchArea(o, 'decks', join(o.contentRoot, 'decks'));
}

/** 라이브러리의 항목도 커밋에 묶은 장면을 부를 수 있다. 어느 항목인지는 알리지 않는다. */
export function watchLibraryInputs(o: Omit<Options, 'objectHomes'>): InputWatch {
	return watchArea(o, 'library', join(o.contentRoot, 'library'));
}

/** 최초 목록을 읽기 전에 건다. 닫은 뒤에는 이미 들어온 운영체제 알림도 전달하지 않는다. */
export function watchBakeInputs(o: Options): InputWatch {
	const watchers: InputWatch[] = [];
	const close = () => watchers.forEach((watcher) => watcher.close());
	try {
		watchers.push(watchDeckInputs(o));
		watchers.push(watchArea(o, 'meta', join(o.contentRoot, 'media/meta')));
		watchers.push(watchArea(o, 'derived', join(o.contentRoot, 'media/derived')));
		for (const root of new Set(o.objectHomes)) {
			watchers.push(watchArea(o, 'objects', root));
		}
		return { close, flush: () => watchers.forEach((watcher) => watcher.flush()) };
	} catch (error) {
		close();
		throw error;
	}
}
