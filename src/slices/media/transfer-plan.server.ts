/** 커밋에서 전송할 전체 목록과 복원할 참고 매체의 등록을 읽는다. */
import { DerivedRole, InvalidDerived } from './derived.values.ts';
import { imageType, readRelationName, RELATION_TEXT } from './derived.wire.ts';
import { isDocument } from './document.server.ts';
import { verifyMediaUses } from './item-media.server.ts';
import type { LibraryMediaUse } from './ports.ts';
import { MediaType } from './media-hash.values.ts';
import { storeHash, storeObject, type MediaObjectJson } from './store.server.ts';

/** 고정한 커밋의 media/meta와 media/derived 아래 일반 파일 전부. */
export type MediaFileJson = { path: string; bytes: Uint8Array; mode: string };

const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const metaPath = /^media\/meta\/([0-9a-f]{2})\/([0-9a-f]{64})\.json$/;
const relationPath = /^media\/derived\/([0-9a-f]{64})\/([^/]+)$/;
/** 파일 관리자가 폴더를 열 때 남기는 파일과 빈 폴더를 커밋하려고 둔 파일. */
const extraPath = /^media\/(?:meta|derived)\/\.(?:DS_Store|gitkeep)$/;

/** JSON.parse가 같은 키를 합치기 전과 후의 필드 수를 추가 칸 안쪽까지 대조한다. */
function fields(text: string) {
	return text.match(/"(?:[^"\\]|\\.)*"(?:\s*:)?/g)?.filter((token) => token.endsWith(':')).length ?? 0;
}

/** 전송 때는 정해진 칸만, 보관본을 열 때는 그림·영상의 추가 칸도 받는다. */
function metadata(text: string, hash: string, restore = false): MediaObjectJson {
	const value: unknown = JSON.parse(text);
	if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('매체 메타를 읽을 수 없습니다.');
	const keys = Object.keys(value);
	const extra = keys.some((key) => !['sha256', 'size', 'type', 'source'].includes(key));
	if (fields(text) !== (restore && extra ? fields(JSON.stringify(value)) : keys.length) ||
		!('sha256' in value) || value.sha256 !== hash ||
		!('size' in value) || typeof value.size !== 'number' ||
		!('type' in value) || typeof value.type !== 'string' ||
		(extra && (!restore || isDocument(value.type))) ||
		('source' in value && (isDocument(value.type) || typeof value.source !== 'string' || !value.source.trim()))) {
		throw new Error(`매체 메타가 올바르지 않습니다. ${hash}`);
	}
	return storeObject({ sha256: hash, size: value.size, type: value.type });
}

/** 영상의 재생용과 포스터, 그림의 표시용 후보가 다른 역할로 기록되는 것을 막는다. */
function accepts(role: DerivedRole, source: string, target: string): boolean {
	if (source.startsWith('video/')) {
		return (role.equals(DerivedRole.PLAY) && target === MediaType.MP4.text) ||
			(role.equals(DerivedRole.POSTER) && target === MediaType.JPEG.text);
	}
	return source.startsWith('image/') && source !== MediaType.SVG.text && imageType(role)?.text === target;
}

/**
 * 재생할 때 한 판을 고르는 일과 별개로 모든 판을 보낸다. 덱·참고의 원본 목록을 생략하면
 * 아직 덱에 넣지 않은 등록분을 포함한 전체 메타를 쓴다. 기기·저장소의 파일 목록으로 추정하지 않는다.
 */
export function mediaTransferPlan(files: readonly MediaFileJson[], originals?: readonly string[]): MediaObjectJson[] {
	const seen = new Set<string>();
	const objects = new Map<string, MediaObjectJson>();
	const links: { source: string; target: string; role: DerivedRole }[] = [];
	for (const { path, mode, bytes } of files) {
		if (mode !== '100644' || seen.has(path)) throw new Error('매체 파일 모드나 중복 경로를 확인하세요.');
		seen.add(path);
		if (extraPath.test(path)) continue;
		const text = decoder.decode(bytes);
		const meta = metaPath.exec(path);
		if (meta && meta[2].startsWith(meta[1])) {
			objects.set(meta[2], metadata(text, meta[2]));
			continue;
		}
		const relation = relationPath.exec(path);
		if (!relation || text !== RELATION_TEXT) throw new Error('매체 경로나 관계 파일을 확인하세요.');
		const derived = readRelationName(relation[2]);
		if (derived instanceof InvalidDerived) throw new Error('매체 관계의 역할·판·해시를 확인하세요.');
		links.push({ source: relation[1], target: derived.hash.hex, role: derived.role });
	}

	function requireObject(hash: string): MediaObjectJson {
		const object = objects.get(hash);
		if (!object) throw new Error(`매체 메타가 없습니다. ${hash}`);
		return object;
	}

	const roots = new Set(originals?.map((hash) => storeHash(hash).hex) ?? objects.keys());
	const needed = new Set(roots);
	for (const { source, target, role } of links) {
		if (!accepts(role, requireObject(source).type, requireObject(target).type)) {
			throw new Error(`매체 형식과 파생본 역할이 다릅니다. ${source} ${role.text}`);
		}
		if (roots.has(source)) needed.add(target);
	}
	return [...needed].sort().map(requireObject);
}

/** 미완성인 다른 등록이 온전한 등록의 검사를 빠뜨리지 않도록 참고 원본과 각 판의 파생본을 따로 찾는다. */
export function registeredObjects(files: readonly MediaFileJson[], hashes: readonly string[]): MediaObjectJson[] {
	const paths = new Map(files.map((file) => [file.path, file]));
	const needed = new Map<string, MediaObjectJson>();
	/** 메타가 없거나 어긋난 매체는 되살린 사본의 검사가 자리와 까닭을 알린다. */
	function registered(hash: string) {
		const file = paths.get(`media/meta/${hash.slice(0, 2)}/${hash}.json`);
		if (file?.mode !== '100644') return;
		try {
			return metadata(decoder.decode(file.bytes), hash, true);
		} catch {
			return;
		}
	}
	for (const hash of new Set(hashes)) {
		const object = registered(hash);
		if (object) needed.set(hash, object);
	}
	const originals = new Map(needed);
	for (const { path, mode, bytes } of files) {
		const relation = relationPath.exec(path);
		if (!relation || mode !== '100644') continue;
		const source = originals.get(relation[1]);
		if (!source || !Buffer.from(bytes).equals(Buffer.from(RELATION_TEXT))) continue;
		const derived = readRelationName(relation[2]);
		if (derived instanceof InvalidDerived) continue;
		const target = registered(derived.hash.hex);
		if (target && accepts(derived.role, source.type, target.type)) needed.set(target.sha256, target);
	}
	return [...needed.values()].sort((a, b) => a.sha256.localeCompare(b.sha256));
}

/**
 * 커밋이 바이트까지 담은 매체를 뺀다. 그 커밋을 받은 기기에 이미 있어 저장소를 거칠 까닭이 없고, 기기의 매체 폴더에는 없을 수 있다.
 * carried는 담은 파일의 해시와 크기다. 메타와 크기가 다르면 다른 파일이므로 빼지 않는다.
 */
export function withoutCarried(plan: readonly MediaObjectJson[], carried: ReadonlyMap<string, number>): MediaObjectJson[] {
	return plan.filter(({ sha256, size }) => carried.get(sha256) !== size);
}

/**
 * 공유·동기화에서는 미사용 메타도 전송한다. 원본이 메타 목록에서 통째로 빠진 경우도 전송 전에 잡는다.
 * 참조와 용도는 커밋이 담은 매체까지 모두 확인하고, 나를 것만 돌려준다.
 */
export function contentTransferPlan(
	files: readonly MediaFileJson[],
	library: { ok: true; mediaUses: readonly LibraryMediaUse[]; value: { hashes: readonly string[] } } | { ok: false },
	deckHashes: readonly string[],
	carried: ReadonlyMap<string, number> = new Map()
): MediaObjectJson[] {
	if (!library.ok) throw new Error('라이브러리의 참조를 확인하세요.');
	const all = mediaTransferPlan(files);
	const registered = new Set(all.map(({ sha256 }) => sha256));
	for (const hash of [...deckHashes, ...library.value.hashes]) {
		if (!registered.has(hash)) throw new Error(`참조한 매체의 메타가 없습니다. ${hash}`);
	}
	verifyMediaUses(library.mediaUses, all);
	return withoutCarried(all, carried);
}
