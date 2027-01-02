/** 반영과 작업 사본의 검사에서는 재생할 한 판을 고르지 않고 관계에 적힌 모든 매체를 확인한다. */
import { lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { runSeveral } from '../../platform/run-several.server.ts';
import type { MediaCheckJson } from './check.server.ts';
import { readRelationName } from './derived.wire.ts';
import { InvalidDerived } from './derived.values.ts';
import { isDocument } from './document.server.ts';
import { derivedDir, metaFile, objectFile, objectHomes } from './homes.server.ts';
import { mediaUseIssue } from './item-media.server.ts';
import type { DeckMediaJson, LibraryMediaUse, ReadCheckout } from './ports.ts';
import { openMediaShelf } from './serve.server.ts';
import { storeHash } from './store.server.ts';
import { mediaTransferPlan, type MediaFileJson } from './transfer-plan.server.ts';

/** 원문 대신 해당 파일과 잘못된 칸을 가리킨다. */
type Issue = { file: string; path: string; rule: string; message: string };
/** 매체 하나에서 찾은 것이다. 여럿을 함께 확인하므로 따로 모은 뒤 내용에 적힌 차례로 잇는다. */
type Found = Pick<MediaCheckJson, 'missing' | 'derived'> & { issues: Issue[] };
type Use = { at: Pick<Issue, 'file' | 'path'> } & ({ kind: 'deck'; deck: string; skipped?: true; segment: string | null } | { kind: 'item' });
/** 검증된 항목에서만 매체를 읽고 라이브러리 오류는 원래 경로 그대로 보낸다. */
type Library = { ok: true; mediaUses: readonly LibraryMediaUse[]; value: { items: readonly { id: string; media: readonly string[] }[] } }
	| { ok: false; issues: Issue[] };

/** 함께 확인하는 매체의 수. 문서는 통째로 읽으므로(하나에 64 MiB까지) 많이 늘리지 않는다. */
const TOGETHER = 4;

const absent = (error: unknown) => error instanceof Error && 'code' in error && error.code === 'ENOENT';

/** 메타와 관계 파일을 읽는 자리. 경로는 내용 폴더 기준이고, 없는 폴더는 비었고 없는 파일은 null이다. */
type Metadata = { names(folder: string): Promise<string[]>; read(path: string): Promise<MediaFileJson | null> };

const orAbsent = <T, U>(found: Promise<T>, none: U): Promise<T | U> => found.catch((error: unknown) => {
	if (absent(error)) return none;
	throw error;
});

const folderMetadata = (root: string): Metadata => ({
	names: async (folder) => (await orAbsent(readdir(join(root, folder), { withFileTypes: true }), [])).map((entry) => {
		if (!entry.isFile()) throw new Error('매체 관계 파일을 확인한다');
		return entry.name;
	}),
	// 바이트를 읽기 전에 일반 파일과 Git에서 받을 수 있는 모드를 확인한다.
	read: async (path) => {
		const info = await orAbsent(lstat(join(root, path)), null);
		if (info === null) return null;
		if (!info.isFile() || (info.mode & 0o111) !== 0) throw new Error('매체 파일 모드를 확인한다');
		const bytes = await orAbsent(readFile(join(root, path)), null);
		return bytes && { path, bytes, mode: '100644' };
	}
});

/** 커밋에서 이미 읽은 원문. 폴더에 펼친 것과 같이 판정한다. */
function committedMetadata(committed: readonly MediaFileJson[]): Metadata {
	const files = new Map(committed.map((file) => [file.path, file]));
	const folders = new Map<string, string[]>();
	for (const path of files.keys()) {
		// 관계 폴더 바로 아래가 아닌 파일도 그 이름째로 넘겨 관계 이름으로 거절하게 한다.
		const [, folder, name] = /^(media\/derived\/[^/]+)\/?(.*)$/s.exec(path) ?? [];
		if (folder) folders.set(folder, [...folders.get(folder) ?? [], name]);
	}
	return {
		names: async (folder) => folders.get(folder) ?? [],
		read: async (path) => {
			const file = files.get(path) ?? null;
			if (file && file.mode !== '100644') throw new Error('매체 파일 모드를 확인한다');
			return file;
		}
	};
}

/** 원본 하나와 관계가 가리키는 메타 전부를 묶는다. 관계 폴더가 없는 구판 원본도 읽는다. */
async function relatedFiles(metadata: Metadata, sha: string) {
	const folder = derivedDir('', storeHash(sha));
	const roles = new Map<string, string>();
	const missingMeta: string[] = [];
	const files: MediaFileJson[] = [];
	for (const name of await metadata.names(folder)) {
		const relation = readRelationName(name);
		const file = relation instanceof InvalidDerived ? null : await metadata.read(join(folder, name));
		if (relation instanceof InvalidDerived || !file) throw new Error('매체 관계 파일을 확인한다');
		files.push(file);
		if (relation.hash.hex !== sha) roles.set(relation.hash.hex, relation.role.text);
	}
	for (const hash of [sha, ...roles.keys()]) {
		const file = await metadata.read(metaFile('', storeHash(hash)));
		if (file) files.push(file);
		else missingMeta.push(hash);
	}
	return { files, roles, missingMeta };
}

/** committed는 커밋에서 읽은 media/meta와 media/derived의 파일이다. 주지 않으면 내용 폴더에서 읽는다. */
type CheckPorts = { readCheckout: ReadCheckout; committed?: readonly MediaFileJson[] };

/** 형식·해시 검증 실패만으로 파일이 없다고 할 수 없다. 실패한 경우에만 실제 저장 위치를 확인한다. */
async function hasFile(homes: string[], hash: string) {
	for (const home of homes) {
		try {
			await lstat(objectFile(home, storeHash(hash)));
			return true;
		} catch (error) {
			if (!absent(error)) throw error;
		}
	}
	return false;
}

/** 원본 하나와 그 관계에 적힌 매체를 모두 확인한다. 저장 검사와 붙여 넣기 전의 확인이 함께 쓴다. */
function mediaChecker(roots: { contentRoot: string; hubRoot: string }, ports: CheckPorts) {
	const metadata = ports.committed ? committedMetadata(ports.committed) : folderMetadata(roots.contentRoot);
	const shelf = openMediaShelf(roots, ports);
	const verified = new Map<string, string>();
	let homes: string[] | undefined;
	async function check([sha, locations]: [string, Use[]]): Promise<Found> {
		const found: Found = { issues: [], missing: [], derived: [] };
		/** 누락된 덱 매체는 기존 명령의 덱·구간·역할 진단을 쓴다. 항목은 JSON 포인터를 유지한다. */
		async function report(hash: string, role: string | undefined, meta: boolean) {
			homes ??= await objectHomes(roots, ports.readCheckout);
			const bytes = await hasFile(homes, hash);
			const rule = role ? (bytes && !meta ? 'media-derived-meta-missing' : 'media-derived-missing')
				: (bytes && !meta ? 'media-meta-missing' : 'media-missing');
			const what = role ? `media:${sha}의 파생본(${role})` : '원본';
			const why = !bytes ? '바이트가 이 기기에 없다' : !meta ? '메타 파일이 없다' : '바이트·크기·형식을 확인한다';
			for (const use of locations) {
				if (use.kind === 'deck' && (!bytes || !meta)) {
					const entry = { deck: use.deck, segment: use.segment, sha256: sha, bytes, meta, ...(use.skipped && { skipped: use.skipped }) };
					if (role) found.derived.push({ ...entry, role, derived: hash });
					else found.missing.push(entry);
				} else found.issues.push({ ...use.at, rule, message: `${what} media:${hash}의 ${why}` });
			}
		}
		try {
			// 전송과 같은 메타·관계 규칙을 먼저 적용한다. 역할이 같아도 이전 판을 빼지 않는다.
			const { files, roles, missingMeta } = await relatedFiles(metadata, sha);
			if (missingMeta.length) {
				for (const hash of missingMeta) await report(hash, roles.get(hash), false);
				return found;
			}
			const plan = mediaTransferPlan(files, [sha]);
			for (const object of plan) {
				if (!await shelf.verified(object.sha256, object)) {
					await report(object.sha256, roles.get(object.sha256), true);
					continue;
				}
				if (object.sha256 === sha) verified.set(sha, object.type);
				if (isDocument(object.type)) {
					const message = `덱에서는 그림·영상만 쓸 수 있다. media:${object.sha256}`;
					for (const { kind, at } of locations) {
						if (kind === 'deck') found.issues.push({ ...at, rule: 'media-format', message });
					}
				}
			}
		} catch {
			for (const { at } of locations) found.issues.push({
				...at, rule: 'media-metadata-invalid', message: `media:${sha}의 메타와 파생본 관계를 확인한다`
			});
		}
		return found;
	}
	return { check, verified };
}

/** 저장 검사가 읽는 원본과 파생본을 같은 경로로 미리 읽는다. 누락과 오류는 저장이 다시 확인한다. */
export async function prepareContentMedia(
	roots: { contentRoot: string; hubRoot: string }, decks: readonly string[], library: Library, ports: CheckPorts, signal: AbortSignal
) {
	const hashes = new Set(decks);
	if (library.ok) {
		for (const { media } of library.value.items) for (const ref of media) hashes.add(ref.slice('media:'.length));
	}
	const { check } = mediaChecker(roots, ports);
	await runSeveral([...hashes], TOGETHER, async (sha) => {
		if (!signal.aborted) await check([sha, []]);
	});
}

/** 덱과 참고 항목이 공유한 원본은 한 번만 검사하고 진단은 각각의 사용처로 돌려준다. */
export async function checkContentMedia(
	roots: { contentRoot: string; hubRoot: string }, decks: DeckMediaJson, library: Library, ports: CheckPorts
) {
	const uses = new Map<string, Use[]>();
	/** 매체를 한 번만 읽더라도 어느 파일에서 고칠지 잃지 않는다. */
	function add(hash: string, use: Use) {
		const locations = uses.get(hash) ?? [];
		locations.push(use);
		uses.set(hash, locations);
	}
	for (const deck of decks.decks) {
		for (const { sha256, segment, skipped } of deck.media) add(sha256, {
			kind: 'deck', deck: deck.id, segment, skipped, at: { file: `decks/${deck.id}/deck.json`, path: segment ?? '' }
		});
	}
	const items = library.ok ? library.value.items : [];
	for (const { id, media } of items) {
		media.forEach((ref, i) => add(ref.slice('media:'.length), {
			kind: 'item', at: { file: `library/items/${id}.json`, path: `/media/${i}` }
		}));
	}
	const { check, verified } = mediaChecker(roots, ports);
	const checked = await runSeveral([...uses], TOGETHER, check);
	const issues = [...(library.ok ? [] : library.issues), ...checked.flatMap((found) => found.issues)];
	// 누락·훼손은 위에서 /media 위치에 보고했다. 용도는 바이트까지 확인한 원본과만 대조한다.
	if (library.ok) {
		for (const use of library.mediaUses) {
			const type = verified.get(use.sha256);
			if (type === undefined) continue;
			const issue = mediaUseIssue(use, type);
			if (issue) issues.push(issue);
		}
	}
	return {
		issues, items: items.length, media: uses.size, decks: decks.decks.length,
		unreadable: decks.unreadable,
		missing: checked.flatMap((found) => found.missing), derived: checked.flatMap((found) => found.derived)
	};
}

/** 커밋에서 읽은 매체 파일만 펼쳐 저장 검사와 같이 판정하고, 덱에 넣으면 저장이 거절될 원본을 고른다. */
export async function unusableDeckMedia(
	files: readonly MediaFileJson[], hashes: readonly string[], hubRoot: string, ports: { readCheckout: ReadCheckout }
): Promise<string[]> {
	const contentRoot = await mkdtemp(join(tmpdir(), 'hub-media-'));
	try {
		for (const { path, bytes, mode } of files) {
			await mkdir(dirname(join(contentRoot, path)), { recursive: true });
			await writeFile(join(contentRoot, path), bytes, { flag: 'wx', mode: mode === '100644' ? 0o644 : 0o755 });
		}
		const { check } = mediaChecker({ contentRoot, hubRoot }, ports);
		const unusable = await runSeveral(hashes, TOGETHER, async (sha) => {
			const { issues, missing, derived } = await check([sha, [{ kind: 'deck', deck: '', segment: null, at: { file: '', path: '' } }]]);
			return issues.length || missing.length || derived.length ? [sha] : [];
		});
		return unusable.flat();
	} finally {
		await rm(contentRoot, { recursive: true, force: true });
	}
}
