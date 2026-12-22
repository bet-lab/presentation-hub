import { stat } from 'node:fs/promises';
import { rankDerived } from './derived.decide.ts';
import { firstUsable, readRelations } from './derived.server.ts';
import { metaFile } from './homes.server.ts';
import { InvalidMediaHash, MediaHash } from './media-hash.values.ts';
import type { DeckMediaJson, ReadCheckout } from './ports.ts';
import { openMediaShelf } from './serve.server.ts';

// 덱이 가리키는 매체가 빠졌는지 본다. 매체 파일은 넣은 기기에만 있으므로, 덱과 메타 파일은 받았는데 이 기기에 바이트가 없을 수 있다.
// 바이트는 있는데 그 내용 폴더에 메타 파일이 없는 것(들이기 명령을 거치지 않았거나 메타 파일을 커밋에 담지 않았다)도 알린다.
// 원본에 관계 파일이 있으면 그 파생본도 본다. 역할마다 플레이어가 쓸 것(쓸 차례에서 이 기기에 바이트가 있는 첫 것)을 고르고,
// 쓸 것이 하나도 없거나 쓸 것의 메타 파일이 없으면 알린다. 관계 파일이 없는 원본(움직이는 그림이나 파생본 도입 전 매체 등)은
// 원본을 그대로 쓰므로 알리지 않는다.

/**
 * 덱이 가리키는 매체 가운데 빠진 것. missing 의 bytes 는 이 기기에 바이트가 있는가, meta 는 그 내용 폴더에 메타 파일이 있는가다
 * (둘 중 하나는 false 다).
 * derived 는 덱이 가리키는 원본(sha256)의 파생본 가운데 빠진 것이다. role 은 역할, derived 는 그 파생본의 sha256 이다.
 * bytes 가 false 면 그 역할로 쓸 파생본의 바이트가 이 기기에 하나도 없고(derived 는 쓸 차례의 맨 앞 것), meta 는 그 파생본의
 * 메타 파일이 내용 폴더에 있는가다(둘 중 하나는 false 다).
 * unreadable 은 덱 파일을 읽지 못해 보지 못한 덱이다. decks 와 media 는 본 덱의 수와 가리킨 매체의 수(겹친 것은 한 번)다
 */
export type MediaCheckJson = {
	missing: { deck: string; segment: string | null; sha256: string; bytes: boolean; meta: boolean }[];
	derived: { deck: string; segment: string | null; sha256: string; role: string; derived: string; bytes: boolean; meta: boolean }[];
	unreadable: string[];
	decks: number;
	media: number;
};

type Found = { bytes: boolean; meta: boolean; derived: { role: string; derived: string; bytes: boolean; meta: boolean }[] };

const NOT_FOUND = new Set(['ENOENT', 'ENOTDIR']);

/** 그 경로에 파일이 있는가. 읽지 못한 까닭이 없는 것이 아니면(권한 등) 던진다 */
const isFile = async (path: string): Promise<boolean> => {
	try {
		return (await stat(path)).isFile();
	} catch (error) {
		if (error instanceof Error && 'code' in error && typeof error.code === 'string' && NOT_FOUND.has(error.code)) return false;
		throw error;
	}
};

/** 그 원본의 파생본 가운데 빠진 것. 역할 이름 차례다 */
const brokenDerived = async (
	contentRoot: string, original: MediaHash,
	has: (sha256: string) => Promise<boolean>, verify?: (sha256: string) => Promise<boolean>
): Promise<Found['derived']> => {
	const relations = await readRelations(contentRoot, original);
	const roles = new Map(relations.map((one) => [one.role.text, one.role]));
	const broken: Found['derived'] = [];
	for (const [name, role] of [...roles].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
		const ranked = rankDerived(relations, role);
		const usable = await firstUsable(ranked, has);
		const pointed = usable ?? ranked[0];
		if (pointed === undefined) continue;
		const meta = await isFile(metaFile(contentRoot, pointed.hash));
		// 재생이 고를 첫 파일의 해시를 본다. 변조된 파일을 건너뛰고 뒷순위 파일로 통과시키지 않는다.
		const bytes = usable !== null && (!verify || await verify(pointed.hash.hex));
		if (!bytes || !meta) broken.push({ role: name, derived: pointed.hash.hex, bytes, meta });
	}
	return broken;
};

/**
 * 내용 폴더(contentRoot)의 덱이 가리키는 매체(decks)를 본다. 바이트는 그 내용 폴더의 매체를 찾는 세 곳에서, 메타 파일과 관계
 * 파일은 그 내용 폴더에서 찾는다. hubRoot 는 이 허브 체크아웃이다
 */
export async function checkDeckMedia(
	o: { contentRoot: string; hubRoot: string; decks: DeckMediaJson; verifyBytes?: boolean },
	ports: { readCheckout: ReadCheckout }
): Promise<MediaCheckJson> {
	const shelf = openMediaShelf({ contentRoot: o.contentRoot, hubRoot: o.hubRoot }, ports);
	const verify = o.verifyBytes ? shelf.verified : undefined;
	// 여러 구간이 함께 가리키는 매체는 한 번만 읽는다
	const seen = new Map<string, Found>();
	const look = async (sha256: string): Promise<Found> => {
		const known = seen.get(sha256);
		if (known !== undefined) return known;
		const hash = MediaHash.parse(sha256);
		const found: Found =
			hash instanceof InvalidMediaHash
				? { bytes: false, meta: false, derived: [] }
				: {
						bytes: await (verify ?? shelf.has)(sha256),
						meta: await isFile(metaFile(o.contentRoot, hash)),
						derived: await brokenDerived(o.contentRoot, hash, shelf.has, verify)
					};
		seen.set(sha256, found);
		return found;
	};
	const missing: MediaCheckJson['missing'] = [];
	const derived: MediaCheckJson['derived'] = [];
	for (const deck of o.decks.decks) {
		for (const media of deck.media) {
			const found = await look(media.sha256);
			const at = { deck: deck.id, segment: media.segment, sha256: media.sha256 };
			if (!found.bytes || !found.meta) missing.push({ ...at, bytes: found.bytes, meta: found.meta });
			for (const broken of found.derived) derived.push({ ...at, ...broken });
		}
	}
	return { missing, derived, unreadable: [...o.decks.unreadable], decks: o.decks.decks.length, media: seen.size };
}
