import { readdir } from 'node:fs/promises';
import type { ByteSize } from './byte-range.values.ts';
import { rankDerived, smallestImage } from './derived.decide.ts';
import { Derivative, ImageCandidate } from './derived.model.ts';
import { DerivedRole } from './derived.values.ts';
import { imageType, readRelationName, type BakeSelectionJson, type DerivedMediaJson, type MediaUseJson } from './derived.wire.ts';
import { derivedDir } from './homes.server.ts';
import { displayPixels } from './image.server.ts';
import { InvalidMediaHash, MediaHash, type MediaType } from './media-hash.values.ts';

// 원본의 파생본을 내용 폴더의 관계 파일에서 읽고, 쓸 것을 고른다. 관계 파일은 git 이 추적하므로 브랜치마다 다를 수 있고,
// 파생본의 바이트는 만든 기기에만 있다. 그래서 쓸 차례(derived.decide.ts)의 앞에서부터 이 기기에 바이트가 있는 첫 것을 쓴다.

const NOT_FOUND = new Set(['ENOENT', 'ENOTDIR']);

/**
 * 내용 폴더에 적힌 그 원본의 파생본들. 관계 파일이 하나도 없으면 빈 목록이다. 그 폴더에서 관계 파일 이름 꼴이 아닌 것과
 * 파일이 아닌 것(폴더, 링크)은 세지 않는다. 읽지 못한 까닭이 없는 것이 아니면(권한 등) 던진다
 */
export async function readRelations(contentRoot: string, original: MediaHash): Promise<Derivative[]> {
	try {
		const entries = await readdir(derivedDir(contentRoot, original), { withFileTypes: true });
		return entries
			.filter((entry) => entry.isFile())
			.map((entry) => readRelationName(entry.name))
			.filter((one): one is Derivative => one instanceof Derivative);
	} catch (error) {
		if (error instanceof Error && 'code' in error && typeof error.code === 'string' && NOT_FOUND.has(error.code)) return [];
		throw error;
	}
}

/** 쓸 차례로 늘어놓은 파생본 가운데 이 기기에 바이트가 있는 첫 것. 없으면 null 이다 */
export async function firstUsable(ranked: readonly Derivative[], has: (sha256: string) => Promise<boolean>): Promise<Derivative | null> {
	for (const one of ranked) if (await has(one.hash.hex)) return one;
	return null;
}

/** 허용한 매체 폴더에서 찾은 파일. 크기와 형식은 그 파일에서 직접 읽는다 */
type Located = { file: string; type: MediaType; size: ByteSize };
type Locate = (sha256: string) => Promise<Located | null>;

/** 그림 역할마다 쓸 차례의 첫 파일만 견준다. 크기가 작아도 다른 그림이거나 표시가 바뀌면 쓸 수 없다 */
async function selectImage(original: MediaHash, source: Located, relations: Derivative[], locate: Locate): Promise<MediaHash> {
	const pixels = await displayPixels(source.file, source.type);
	if (pixels === null) return original;
	const candidate = async (role: DerivedRole): Promise<ImageCandidate | null> => {
		for (const one of rankDerived(relations, role)) {
			const found = await locate(one.hash.hex);
			if (found === null) continue;
			if (found.type !== imageType(role) || found.size.bytes >= source.size.bytes) return null;
			if ((await displayPixels(found.file, found.type)) !== pixels) return null;
			return new ImageCandidate(one.hash, found.size);
		}
		return null;
	};
	const webp = await candidate(DerivedRole.WEBP);
	const avif = await candidate(DerivedRole.AVIF);
	return smallestImage(new ImageCandidate(original, source.size), webp, avif).hash;
}

/** 같은 원본에 픽셀 읽기가 섞이면 원본을 내장한다. 원본과 선택한 해시 각각 한 번씩 적용한다 */
function usesByHash(uses: readonly MediaUseJson[]): Map<string, boolean> {
	const seen = new Map<string, boolean>();
	for (const { ref, pixels } of uses) {
		const sha = ref.slice('media:'.length);
		if (!ref.startsWith('media:') || MediaHash.parse(sha) instanceof InvalidMediaHash) throw new Error(`매체 참조가 틀렸다: ${ref}`);
		seen.set(sha, pixels || seen.get(sha) === true);
	}
	return seen;
}

/** 발표와 PDF, 굽기에서 같은 원본과 관계 파일을 읽어 재생·표시할 파생본을 고른다. 쓸 파생본이 없으면 표에 싣지 않는다 */
async function choose(contentRoot: string, uses: Map<string, boolean>, locate: Locate): Promise<DerivedMediaJson> {
	const rows: DerivedMediaJson = [];
	const has = async (sha: string): Promise<boolean> => (await locate(sha)) !== null;
	for (const [hex, pixels] of uses) {
		const original = MediaHash.parse(hex);
		if (original instanceof InvalidMediaHash) continue;
		const relations = await readRelations(contentRoot, original);
		if (relations.length === 0) continue;
		const source = await locate(hex);
		let play: string | null = null;
		if (source?.type.text.startsWith('image/') === true) {
			if (!pixels && relations.some((one) => imageType(one.role) !== null)) {
				const selected = await selectImage(original, source, relations, locate);
				if (selected.hex !== hex) play = selected.hex;
			}
		} else {
			play = (await firstUsable(rankDerived(relations, DerivedRole.PLAY), has))?.hash.hex ?? null;
		}
		const poster = await firstUsable(rankDerived(relations, DerivedRole.POSTER), has);
		if (play !== null || poster !== null) rows.push({ original: hex, play, poster: poster?.hash.hex ?? null });
	}
	return rows;
}

/** 사용처를 넘기거나, 픽셀을 읽지 않는 덱이면 종전처럼 원본 해시 목록만 넘길 수 있다 */
export function derivedMedia(
	o: { contentRoot: string } & ({ originals: readonly string[] } | { uses: readonly MediaUseJson[] }),
	locate: Locate
): Promise<DerivedMediaJson> {
	const uses = 'uses' in o ? usesByHash(o.uses) : new Map(o.originals.map((sha) => [sha, false]));
	return choose(o.contentRoot, uses, locate);
}

/**
 * 원본 참조를 바꾸지 않고 해시 표를 따로 싣는다. 같은 파생본은 한 번만 싣고, 포스터는 직접 참조할 때만 넣는다.
 * 실제 출력할 바이트의 존재와 해시는 굽기가 읽을 때 확인한다.
 */
export async function selectForBake(
	o: { contentRoot: string; uses: readonly MediaUseJson[] },
	locate: Locate
): Promise<BakeSelectionJson> {
	const originals = usesByHash(o.uses);
	const rows = await choose(o.contentRoot, originals, locate);
	const picked = new Map(rows.map((row) => [row.original, row.play]));
	const aliases: Record<string, string> = {};
	const selected: MediaUseJson[] = [];
	for (const [original, pixels] of originals) {
		const hash = picked.get(original) ?? original;
		aliases[original] = hash;
		selected.push({ ref: `media:${hash}`, pixels });
	}
	const media = Array.from(usesByHash(selected), ([hash, pixels]) => ({ ref: `media:${hash}`, pixels }));
	return { media, aliases };
}
