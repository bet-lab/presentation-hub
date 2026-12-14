// 내용 폴더의 덱 파일을 읽는다. 덱 하나는 decks/<덱 id>/deck.json 이다. 읽기는 파일의 바이트를 바꾸지 않는다.
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { deckIdIssue, deckNotFound, readDeck, type DeckIssueJson, type DeckListJson } from './deck.wire.ts';
import type { DeckJson } from './format.wire.ts';
import type { SceneMetaListJson } from './ports.ts';
import type { SceneMetas } from './scene-meta.model.ts';
import { readSceneMetas } from './scene-meta.wire.ts';

/** 덱 하나를 연 결과. deck 은 지금 판이다 */
export type OpenDeckJson = { ok: true; deck: DeckJson; warnings: DeckIssueJson[] } | { ok: false; errors: DeckIssueJson[] };

// 파일이 없다는 답. 폴더가 없거나(ENOENT), 길의 중간이 폴더가 아니거나(ENOTDIR), deck.json 이 폴더인 것(EISDIR)이다
const NOT_FOUND = new Set(['ENOENT', 'ENOTDIR', 'EISDIR']);
const isNotFound = (error: unknown): boolean =>
	error instanceof Error && 'code' in error && typeof error.code === 'string' && NOT_FOUND.has(error.code);

const open = async (contentRoot: string, id: string, scenes: SceneMetas): Promise<OpenDeckJson> => {
	const invalid = deckIdIssue(id);
	if (invalid !== null) return { ok: false, errors: [invalid] };
	let text: string;
	try {
		text = await readFile(join(contentRoot, 'decks', id, 'deck.json'), 'utf8');
	} catch (error) {
		if (isNotFound(error)) return { ok: false, errors: [deckNotFound(id)] };
		throw error;
	}
	const read = readDeck(text, { id, scenes });
	// 읽은 값은 파일 꼴(DeckJson)에 맞는다. 둘이 어긋나면 여기서 타입 검사가 실패한다
	const opened: OpenDeckJson = read;
	return opened;
};

/** 덱 하나를 연다. id 가 덱 id 꼴이 아니면 파일을 찾지 않는다 */
export async function openDeck(o: { contentRoot: string; id: string; scenes: SceneMetaListJson }): Promise<OpenDeckJson> {
	return open(o.contentRoot, o.id, readSceneMetas(o.scenes));
}

/** decks/ 아래의 덱 폴더 이름. 덱 id 꼴이 아닌 이름과 폴더가 아닌 항목은 건너뛴다. 이름 차례다 */
const deckFolders = async (decks: string): Promise<string[]> => {
	let names: string[];
	try {
		names = await readdir(decks);
	} catch (error) {
		if (isNotFound(error)) return [];
		throw error;
	}
	const folders: string[] = [];
	for (const name of names.sort()) {
		if (deckIdIssue(name) !== null) continue;
		const info = await stat(join(decks, name)).catch((error: unknown) => {
			if (isNotFound(error)) return null;
			throw error;
		});
		if (info?.isDirectory() === true) folders.push(name);
	}
	return folders;
};

/** 덱 목록. 읽지 못한 덱은 제목이나 캔버스를 지어내지 않고 unreadable 에 싣는다 */
export async function listDecks(o: { contentRoot: string; scenes: SceneMetaListJson }): Promise<DeckListJson> {
	const scenes = readSceneMetas(o.scenes);
	const list: DeckListJson = { decks: [], unreadable: [] };
	for (const id of await deckFolders(join(o.contentRoot, 'decks'))) {
		const opened = await open(o.contentRoot, id, scenes);
		if (opened.ok) {
			const { title, canvas, theme } = opened.deck;
			list.decks.push({ id, title, canvas: { w: canvas.w, h: canvas.h }, theme, warnings: opened.warnings });
		} else {
			list.unreadable.push({ id, errors: opened.errors });
		}
	}
	return list;
}
