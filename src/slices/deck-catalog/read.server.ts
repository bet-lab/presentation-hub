// 내용 폴더의 덱 파일을 읽는다. 덱 하나는 decks/<덱 id>/deck.json 이다. 읽기는 파일의 바이트를 바꾸지 않는다.
import { createHash } from 'node:crypto';
import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { deckNotFound, deckUnreadable } from './deck.wire.ts';
import { missingIndex, type DeckListJson } from './list.wire.ts';
import type { CheckDeckId, DeckJson, DeckReader, OpenDeckJson } from './ports.ts';

// 파일이 없다는 답. 폴더가 없거나(ENOENT), 길의 중간이 폴더가 아닌 것(ENOTDIR)이다
const NOT_FOUND = new Set(['ENOENT', 'ENOTDIR']);
const codeOf = (error: unknown): string | null =>
	error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : null;
const isNotFound = (error: unknown): boolean => NOT_FOUND.has(codeOf(error) ?? '');

/**
 * 덱 하나의 파일을 읽지 못한 것(권한, deck.json 자리의 폴더 등)은 그 덱의 일이다. 오류 코드만 글에 싣고(오류의 글에는
 * 기기의 절대 경로가 있다) 다른 덱을 막지 않는다. 오류 코드가 없는 예외는 이 함수가 다룰 일이 아니라 다시 던진다
 */
const unreadable = (id: string, error: unknown): OpenDeckJson => {
	const code = codeOf(error);
	if (code === null) throw error;
	return { ok: false, errors: [deckUnreadable(id, code)] };
};

/** 덱을 열고, 연 바이트의 태그를 함께 준다. 저장 주소의 ETag와 같은 값이다. 파일을 읽지 못했으면 태그가 없다 */
const readDeck = async (reader: DeckReader, contentRoot: string, id: string): Promise<{ opened: OpenDeckJson; tag?: string }> => {
	const invalid = reader.deckIdIssue(id);
	if (invalid !== null) return { opened: { ok: false, errors: [invalid] } };
	let bytes: Buffer;
	try {
		bytes = await readFile(join(contentRoot, 'decks', id, 'deck.json'));
	} catch (error) {
		return { opened: isNotFound(error) ? { ok: false, errors: [deckNotFound(id)] } : unreadable(id, error) };
	}
	return {
		opened: reader.openDeckText({ id, text: bytes.toString('utf8') }),
		tag: '"' + createHash('sha256').update(bytes).digest('hex') + '"'
	};
};

/** 연 바이트의 태그. 발표 사본은 같은 글이 저장된 뒤에만 원본을 고칠 수 있다. */
export const openDeckSource = async (reader: DeckReader, contentRoot: string, id: string, text?: string): Promise<{ opened: OpenDeckJson; tag?: string }> =>
	text === undefined ? readDeck(reader, contentRoot, id) : {
		opened: reader.openDeckText({ id, text }), tag: '"' + createHash('sha256').update(text).digest('hex') + '"'
	};

/** text를 주면 덱 파일 대신 그 글을 연다 */
export const openDeck = async (reader: DeckReader, contentRoot: string, id: string, text?: string): Promise<OpenDeckJson> =>
	(await openDeckSource(reader, contentRoot, id, text)).opened;

/** 그 id의 덱 파일이 없는지. 있는데 읽지 못하는 것은 없는 것이 아니다 */
export const lacksDeck = async (contentRoot: string, id: string, deckIdIssue: CheckDeckId): Promise<boolean> => {
	if (deckIdIssue(id) !== null) return true;
	try {
		await stat(join(contentRoot, 'decks', id, 'deck.json'));
		return false;
	} catch (error) {
		return isNotFound(error);
	}
};

/**
 * decks/ 아래의 덱 폴더 이름. 덱 id 꼴이 아닌 이름과 폴더가 아닌 항목은 건너뛴다. 이름 차례다. 폴더인지 보지 못한 항목은
 * 그 덱의 일이라 덱을 연 결과(deck-unreadable)를 함께 싣는다. decks/ 자체를 읽지 못하면(없는 것 말고) 던진다
 */
const deckFolders = async (decks: string, deckIdIssue: CheckDeckId): Promise<{ id: string; failed: OpenDeckJson | null }[]> => {
	let names: string[];
	try {
		names = await readdir(decks);
	} catch (error) {
		if (isNotFound(error)) return [];
		throw error;
	}
	const folders: { id: string; failed: OpenDeckJson | null }[] = [];
	for (const name of names.sort()) {
		if (deckIdIssue(name) !== null) continue;
		try {
			if ((await stat(join(decks, name))).isDirectory()) folders.push({ id: name, failed: null });
		} catch (error) {
			if (!isNotFound(error)) folders.push({ id: name, failed: unreadable(name, error) });
		}
	}
	return folders;
};

/** 덱 목록과 같은 폴더들의 실제 경로. 내용은 열지 않고, deck.json 이 폴더 밖 파일을 가리킬 때 그 원본도 보호한다. */
export async function deckSourcePaths(contentRoot: string, deckIdIssue: CheckDeckId): Promise<string[]> {
	const decks = join(contentRoot, 'decks');
	const paths: string[] = [];
	for (const { id, failed } of await deckFolders(decks, deckIdIssue)) {
		if (failed) continue;
		try {
			const dir = await realpath(join(decks, id));
			paths.push(dir);
			const file = join(dir, 'deck.json');
			if ((await lstat(file)).isSymbolicLink() && (await stat(file)).isFile()) paths.push(await realpath(file));
		} catch (error) {
			// 목록처럼 다른 덱의 끊어진 링크나 읽기 오류는 그 덱에만 둔다. 선택한 덱의 오류는 openDeck 이 알린다.
			if (codeOf(error) === null) throw error;
		}
	}
	return paths;
}

/** 덱 하나를 연 결과와, 연 바이트의 태그 */
export type OpenedDeck = { id: string; tag?: string; opened: OpenDeckJson };

/** 내용 폴더의 덱을 이름 차례로 모두 연다. 읽지 못한 덱은 그 까닭을 싣고 다른 덱을 막지 않는다 */
export async function openDecks(reader: DeckReader, contentRoot: string): Promise<OpenedDeck[]> {
	const decks: OpenedDeck[] = [];
	for (const { id, failed } of await deckFolders(join(contentRoot, 'decks'), reader.deckIdIssue)) {
		decks.push({ id, ...(failed ? { opened: failed } : await readDeck(reader, contentRoot, id)) });
	}
	return decks;
}

/** 목록과 PDF에서 같은 기준으로 활성 구간의 장면 경고만 번호와 이름을 붙여 알린다. */
export function missingSlides(opened: OpenDeckJson, shown?: DeckJson) {
	if (!opened.ok) return [];
	return opened.warnings.flatMap((issue) => {
		const index = missingIndex(issue);
		if (index === null) return [];
		const slide = opened.deck.segments[index];
		if (!slide) return [];
		const at = shown ? shown.segments.findIndex(row => row.id === slide.id) : index;
		const number = opened.deck.firstPage === undefined ? (opened.sourceIndices?.[index] ?? index) + 1 : opened.deck.firstPage + at;
		return at < 0 ? [] : [{ segment: slide.id, number, scene: slide.scene }];
	});
}

/** 덱 목록. 읽지 못한 덱은 제목이나 캔버스를 지어내지 않고 unreadable 에 싣는다 */
export async function listDecks(
	reader: DeckReader, o: { contentRoot: string }, older?: (deck: DeckJson) => { segment: string; label: string }[],
	output: (deck: DeckJson) => DeckJson = (deck) => deck
): Promise<DeckListJson> {
	const list: DeckListJson = { decks: [], unreadable: [] };
	for (const { id, tag, opened } of await openDecks(reader, o.contentRoot)) {
		if (opened.ok) {
			const { title, canvas, theme, segments } = opened.deck;
			const scenes = [...new Set(segments.map(({ scene }) => scene))];
			const shown = output(opened.deck);
			const excluded = segments.length - shown.segments.length;
			const missing = missingSlides(opened, shown);
			const places = older?.(shown).map(({ segment, label }) => ({ reason: 'migration' as const, segment, label, beat: 0 }));
			list.decks.push({
				id, tag, title, canvas: { w: canvas.w, h: canvas.h }, theme, segmentCount: shown.segments.length, ...(excluded && { excluded }), scenes,
				warnings: opened.warnings, ...(missing.length && { missing }),
				...(places?.length && tag && { bake: { input: tag.slice(1, -1), state: 'failed', different: [], places } })
			});
		} else {
			list.unreadable.push({ id, errors: opened.errors });
		}
	}
	return list;
}
