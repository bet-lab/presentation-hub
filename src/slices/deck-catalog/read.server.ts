// 내용 폴더의 덱 파일을 읽는다. 덱 하나는 decks/<덱 id>/deck.json 이다. 읽기는 파일의 바이트를 바꾸지 않는다.
import { lstat, readdir, readFile, realpath, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { deckIdIssue, deckNotFound, deckUnreadable, readDeck, type DeckIssueJson } from './deck.wire.ts';
import type { DeckJson, JsonValue } from './format.wire.ts';
import type { DeckListJson } from './list.wire.ts';
import type { SceneMetaListJson } from './ports.ts';
import type { SceneMetas } from './scene-meta.model.ts';
import { readSceneMetas } from './scene-meta.wire.ts';

/** 덱 하나를 연 결과. deck 은 지금 판이다 */
export type OpenDeckJson = { ok: true; deck: DeckJson; warnings: DeckIssueJson[] } | { ok: false; errors: DeckIssueJson[] };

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

const open = async (contentRoot: string, id: string, scenes: SceneMetas): Promise<OpenDeckJson> => {
	const invalid = deckIdIssue(id);
	if (invalid !== null) return { ok: false, errors: [invalid] };
	let text: string;
	try {
		text = await readFile(join(contentRoot, 'decks', id, 'deck.json'), 'utf8');
	} catch (error) {
		if (isNotFound(error)) return { ok: false, errors: [deckNotFound(id)] };
		return unreadable(id, error);
	}
	const read = readDeck(text, { id, scenes });
	// 읽은 값은 파일 꼴(DeckJson)에 맞는다. 둘이 어긋나면 여기서 타입 검사가 실패한다
	const opened: OpenDeckJson = read;
	return opened;
};

/** 내장 덱도 내용 덱과 같은 파일 판독과 장면 칸 검사를 거친다. 내용 폴더를 훑거나 파일을 만들지 않는다. */
export function openDeckText(deck: { id: string; text: string }, scenes: SceneMetaListJson): OpenDeckJson {
	return readDeck(deck.text, { id: deck.id, scenes: readSceneMetas(scenes) });
}

/** 덱 하나를 연다. id 가 덱 id 꼴이 아니면 파일을 찾지 않는다 */
export async function openDeck(o: { contentRoot: string; id: string; scenes: SceneMetaListJson }): Promise<OpenDeckJson> {
	return open(o.contentRoot, o.id, readSceneMetas(o.scenes));
}

/**
 * decks/ 아래의 덱 폴더 이름. 덱 id 꼴이 아닌 이름과 폴더가 아닌 항목은 건너뛴다. 이름 차례다. 폴더인지 보지 못한 항목은
 * 그 덱의 일이라 덱을 연 결과(deck-unreadable)를 함께 싣는다. decks/ 자체를 읽지 못하면(없는 것 말고) 던진다
 */
const deckFolders = async (decks: string): Promise<{ id: string; failed: OpenDeckJson | null }[]> => {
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
export async function deckSourcePaths(contentRoot: string): Promise<string[]> {
	const decks = join(contentRoot, 'decks');
	const paths: string[] = [];
	for (const { id, failed } of await deckFolders(decks)) {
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

/** 덱 목록. 읽지 못한 덱은 제목이나 캔버스를 지어내지 않고 unreadable 에 싣는다 */
export async function listDecks(o: { contentRoot: string; scenes: SceneMetaListJson }): Promise<DeckListJson> {
	const scenes = readSceneMetas(o.scenes);
	const list: DeckListJson = { decks: [], unreadable: [] };
	for (const { id, failed } of await deckFolders(join(o.contentRoot, 'decks'))) {
		const opened = failed ?? (await open(o.contentRoot, id, scenes));
		if (opened.ok) {
			const { title, canvas, theme, segments } = opened.deck;
			list.decks.push({ id, title, canvas: { w: canvas.w, h: canvas.h }, theme, segmentCount: segments.length, warnings: opened.warnings });
		} else {
			list.unreadable.push({ id, errors: opened.errors });
		}
	}
	return list;
}

/** 장면의 현재 판으로 한 구간을 열어 실제 덱과 같은 재귀 검사·오류 위치를 쓴다. */
export function checkPreview(scene: { id: string; version: number; [key: string]: JsonValue }, props: JsonValue, beats: number[]): string | null {
	const id = 'preview';
	const segment = { id, scene: scene.id, sceneVersion: scene.version, seed: 0, props, beats: beats.map((at) => ({ at })) };
	const deck = { v: 1, id, title: id, theme: 'default', canvas: { w: 1280, h: 720 }, segments: [segment] };
	const result = readDeck(JSON.stringify(deck), { id, scenes: readSceneMetas({ scenes: [scene] }) });
	const issue = result.ok ? result.warnings[0] : result.errors[0];
	return issue ? `${issue.path.replace(/^\/segments\/0\//, '')} ${issue.message}` : null;
}
