// 내용 폴더의 덱마다 가리키는 매체를 모은다. 덱을 검사하지 않고 파일의 글만 읽으므로(media-refs.wire.ts) 세대 없이 돈다.
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { deckIdIssue } from './deck.wire.ts';
import { deckMediaHashes, mediaHashesIn, readDeckMediaRefs, type DeckMediaRefJson } from './media-refs.wire.ts';
import type { FieldJson, SceneMetaListJson } from './ports.ts';
import { isJsonObject, type JsonValue } from './props.values.ts';
import type { OpenDeckJson } from './read.server.ts';

/**
 * 연 덱이 가리키는 매체의 sha256. 처음 나온 차례이고 겹친 것은 한 번만 적는다. 열지 못한 덱은 가리키는 것이 없다.
 * 배선이 이 목록을 media 의 창구에 넘겨 그 덱의 파생본 표를 짓는다
 */
export function openedDeckMedia(opened: OpenDeckJson): string[] {
	return opened.ok ? deckMediaHashes(opened.deck) : [];
}

/**
 * 덱을 열 때 검사한 그 세대의 장면 메타에서 매체 칸만 따라간다. 목록 안까지 내려가고, 여러 곳에서 함께 쓰는 원본은
 * 처음 나온 차례를 지키되 한 곳이라도 픽셀을 읽으면 모두 그 원본을 쓴다. 열지 못한 덱에는 사용처가 없다.
 */
export function openedDeckMediaUses(opened: OpenDeckJson, scenes: SceneMetaListJson): { ref: string; pixels: boolean }[] {
	return opened.ok ? segmentMediaUses(opened.deck.segments, scenes) : [];
}

/** 썸네일은 같은 선언을 따라 그 자리의 구간이 실제로 그리는 매체만 서명한다. */
export function segmentMediaUses(
	segments: readonly { scene: string; sceneVersion: number; props: JsonValue }[],
	scenes: SceneMetaListJson
): { ref: string; pixels: boolean }[] {
	const byId = new Map(scenes.scenes.map((scene) => [scene.id, scene]));
	const uses = new Map<string, boolean>();
	/** 목록과 선택한 갈래 안의 매체만 이름별로 합친다. 값과 칸의 꼴은 openDeck 에서 이미 맞췄다 */
	const visit = (field: FieldJson, value: JsonValue): void => {
		if (field.kind === 'media' && typeof value === 'string') {
			uses.set(value, field.pixels || uses.get(value) === true);
		} else if (field.kind === 'list' && Array.isArray(value)) {
			for (const item of value) visit(field.item, item);
		} else if (field.kind === 'variant' && isJsonObject(value)) {
			const key = Object.hasOwn(value, field.tag) ? value[field.tag] : undefined;
			if (typeof key === 'string' && Object.hasOwn(field.cases, key)) visitTable(field.cases[key], value);
		}
	};
	/** 파일에 적은 차례로 제 열쇠만 본다. 이름이 겹치는 다른 갈래의 매체 칸은 쓰지 않는다. */
	const visitTable = (table: Record<string, FieldJson> | undefined, props: Record<string, JsonValue>): void => {
		if (!table) return;
		for (const [name, value] of Object.entries(props)) {
			const field = Object.hasOwn(table, name) ? table[name] : undefined;
			if (field !== undefined) visit(field, value);
		}
	};
	for (const segment of segments) {
		if (!isJsonObject(segment.props)) continue;
		const scene = byId.get(segment.scene);
		// 허브는 장면이 없거나 판이 달라도 덱을 연다. 무대에서 옮기기 전에는 칸을 알 수 없으므로 원본을 모두 보존한다.
		if (scene === undefined || scene.version !== segment.sceneVersion) {
			for (const sha of mediaHashesIn(segment.props)) uses.set(`media:${sha}`, true);
			continue;
		}
		visitTable(scene.fields, segment.props);
	}
	return Array.from(uses, ([ref, pixels]) => ({ ref, pixels }));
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

/** 공유·동기화할 판의 덱 원문에서만 모은다. 읽지 못한 덱 때문에 매체가 빠진 채로 전송하지 않는다. */
export function committedDeckHashes(files: readonly { path: string; bytes: Uint8Array }[]): string[] {
	const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
	const hashes = new Set<string>();
	for (const { path, bytes } of files) {
		const refs = readDeckMediaRefs(decoder.decode(bytes));
		if (!refs) throw new Error(`덱의 매체 참조를 읽지 못했다. ${path}`);
		for (const { sha256 } of refs) hashes.add(sha256);
	}
	return [...hashes];
}
