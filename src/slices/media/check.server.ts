import { stat } from 'node:fs/promises';
import { metaFile } from './homes.server.ts';
import { InvalidMediaHash, MediaHash } from './media-hash.values.ts';
import type { DeckMediaJson, ReadCheckout } from './ports.ts';
import { openMediaShelf } from './serve.server.ts';

// 덱이 가리키는 매체가 빠졌는지 본다. 매체 파일은 넣은 기기에만 있으므로, 덱과 메타 파일은 받았는데 이 기기에 바이트가 없을 수 있다.
// 바이트는 있는데 그 내용 폴더에 메타 파일이 없는 것(들이기 명령을 거치지 않았거나 메타 파일을 커밋에 담지 않았다)도 알린다.

/**
 * 덱이 가리키는 매체 가운데 빠진 것. bytes 는 이 기기에 바이트가 있는가, meta 는 그 내용 폴더에 메타 파일이 있는가다(둘 중 하나는
 * false 다). unreadable 은 덱 파일을 읽지 못해 보지 못한 덱이다. decks 와 media 는 본 덱의 수와 가리킨 매체의 수(겹친 것은 한 번)다
 */
export type MediaCheckJson = {
	missing: { deck: string; segment: string | null; sha256: string; bytes: boolean; meta: boolean }[];
	unreadable: string[];
	decks: number;
	media: number;
};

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

/**
 * 내용 폴더(contentRoot)의 덱이 가리키는 매체(decks)를 본다. 바이트는 그 내용 폴더의 매체를 찾는 세 곳에서, 메타 파일은 그 내용
 * 폴더에서 찾는다. hubRoot 는 이 허브 체크아웃이다
 */
export async function checkDeckMedia(
	o: { contentRoot: string; hubRoot: string; decks: DeckMediaJson },
	ports: { readCheckout: ReadCheckout }
): Promise<MediaCheckJson> {
	const shelf = openMediaShelf({ contentRoot: o.contentRoot, hubRoot: o.hubRoot }, ports);
	// 여러 구간이 함께 가리키는 매체는 한 번만 읽는다
	const seen = new Map<string, { bytes: boolean; meta: boolean }>();
	const look = async (sha256: string): Promise<{ bytes: boolean; meta: boolean }> => {
		const known = seen.get(sha256);
		if (known !== undefined) return known;
		const hash = MediaHash.parse(sha256);
		const found =
			hash instanceof InvalidMediaHash
				? { bytes: false, meta: false }
				: { bytes: await shelf.has(sha256), meta: await isFile(metaFile(o.contentRoot, hash)) };
		seen.set(sha256, found);
		return found;
	};
	const missing: MediaCheckJson['missing'] = [];
	for (const deck of o.decks.decks) {
		for (const media of deck.media) {
			const found = await look(media.sha256);
			if (!found.bytes || !found.meta) missing.push({ deck: deck.id, segment: media.segment, sha256: media.sha256, ...found });
		}
	}
	return { missing, unreadable: [...o.decks.unreadable], decks: o.decks.decks.length, media: seen.size };
}
