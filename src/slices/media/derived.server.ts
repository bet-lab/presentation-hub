import { readdir } from 'node:fs/promises';
import { rankDerived } from './derived.decide.ts';
import { Derivative } from './derived.model.ts';
import { DerivedRole } from './derived.values.ts';
import { readRelationName, type DerivedMediaJson } from './derived.wire.ts';
import { derivedDir } from './homes.server.ts';
import { InvalidMediaHash, MediaHash } from './media-hash.values.ts';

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

/**
 * 원본(originals, sha256)마다 고른 파생본의 표. 관계 파일은 내용 폴더(contentRoot)에서 읽고, 바이트가 있는지는 has 로 본다.
 * 쓸 파생본이 하나도 없는 원본과 sha256 꼴이 아닌 글은 표에 넣지 않는다. 넘긴 차례이고 겹친 원본은 한 번만 적는다
 */
export async function derivedMedia(
	o: { contentRoot: string; originals: readonly string[] },
	has: (sha256: string) => Promise<boolean>
): Promise<DerivedMediaJson> {
	const rows: DerivedMediaJson = [];
	for (const hex of new Set(o.originals)) {
		const original = MediaHash.parse(hex);
		if (original instanceof InvalidMediaHash) continue;
		const relations = await readRelations(o.contentRoot, original);
		const play = await firstUsable(rankDerived(relations, DerivedRole.PLAY), has);
		const poster = await firstUsable(rankDerived(relations, DerivedRole.POSTER), has);
		if (play !== null || poster !== null) {
			rows.push({ original: original.hex, play: play?.hash.hex ?? null, poster: poster?.hash.hex ?? null });
		}
	}
	return rows;
}
