// 내용 폴더의 덱마다 가리키는 매체를 모은다. 덱을 검사하지 않고 파일의 글만 읽으므로(media-refs.wire.ts) 세대 없이 돈다.
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { deckIdIssue } from './deck.wire.ts';
import { deckMediaHashes, readDeckMediaRefs, type DeckMediaRefJson } from './media-refs.wire.ts';
import type { OpenDeckJson } from './read.server.ts';

/**
 * 연 덱이 가리키는 매체의 sha256. 처음 나온 차례이고 겹친 것은 한 번만 적는다. 열지 못한 덱은 가리키는 것이 없다.
 * 배선이 이 목록을 media 의 창구에 넘겨 그 덱의 파생본 표를 짓는다
 */
export function openedDeckMedia(opened: OpenDeckJson): string[] {
	return opened.ok ? deckMediaHashes(opened.deck) : [];
}

/**
 * 덱마다 가리키는 매체. decks 는 이름 차례이고, 매체를 가리키지 않는 덱도 든다. unreadable 은 덱 파일을 읽지 못했거나 그 글이
 * JSON 이 아니어서 보지 못한 덱의 id 다
 */
export type DeckMediaListJson = { decks: { id: string; media: DeckMediaRefJson[] }[]; unreadable: string[] };

// 없다는 답. 폴더나 파일이 없거나(ENOENT), 길의 중간이 폴더가 아닌 것(ENOTDIR)이다
const NOT_FOUND = new Set(['ENOENT', 'ENOTDIR']);
const codeOf = (error: unknown): string | null =>
	error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : null;

/** decks/ 아래의 이름. 덱 id 꼴인 것만, 이름 차례다. decks/ 가 없으면 덱이 없는 것이고, 읽지 못한 다른 까닭은 던진다 */
const deckNames = async (decks: string): Promise<string[]> => {
	try {
		return (await readdir(decks)).filter((name) => deckIdIssue(name) === null).sort();
	} catch (error) {
		if (NOT_FOUND.has(codeOf(error) ?? '')) return [];
		throw error;
	}
};

/**
 * 내용 폴더의 덱이 가리키는 매체. deck.json 이 없는 폴더는 덱이 아니라 건너뛴다. 읽지 못한 덱(권한, deck.json 자리의 폴더,
 * JSON 이 아닌 글)은 다른 덱을 막지 않고 unreadable 에 싣는다. 오류 코드가 없는 예외는 다시 던진다
 */
export async function listDeckMedia(o: { contentRoot: string }): Promise<DeckMediaListJson> {
	const decks = join(o.contentRoot, 'decks');
	const list: DeckMediaListJson = { decks: [], unreadable: [] };
	for (const id of await deckNames(decks)) {
		let text: string;
		try {
			text = await readFile(join(decks, id, 'deck.json'), 'utf8');
		} catch (error) {
			const code = codeOf(error);
			if (code === null) throw error;
			if (!NOT_FOUND.has(code)) list.unreadable.push(id);
			continue;
		}
		const media = readDeckMediaRefs(text);
		if (media === null) list.unreadable.push(id);
		else list.decks.push({ id, media });
	}
	return list;
}
