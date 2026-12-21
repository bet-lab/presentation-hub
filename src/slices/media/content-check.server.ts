/** 반영과 작업 사본의 검사에서는 재생할 한 판을 고르지 않고 관계에 적힌 모든 매체를 확인한다. */
import { lstat, readFile, readdir } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { readRelationName } from './derived.wire.ts';
import { InvalidDerived } from './derived.values.ts';
import { isDocument } from './document.server.ts';
import { derivedDir, metaFile } from './homes.server.ts';
import type { DeckMediaJson, ReadCheckout } from './ports.ts';
import { openMediaShelf } from './serve.server.ts';
import { storeHash } from './store.server.ts';
import { mediaTransferPlan, type MediaFileJson } from './transfer-plan.server.ts';

/** 원문 대신 해당 파일과 잘못된 칸을 가리킨다. */
type Issue = { file: string; path: string; rule: string; message: string };
type Use = { kind: 'deck' | 'item'; at: Pick<Issue, 'file' | 'path'> };
/** 검증된 항목에서만 매체를 읽고 라이브러리 오류는 원래 경로 그대로 보낸다. */
type Library = { ok: true; value: { items: readonly { id: string; media: readonly string[] }[] } }
	| { ok: false; issues: Issue[] };

/** 바이트를 읽기 전에 일반 파일과 Git에서 받을 수 있는 모드를 확인한다. */
async function metadataFile(root: string, file: string): Promise<MediaFileJson> {
	const info = await lstat(file);
	if (!info.isFile() || (info.mode & 0o111) !== 0) throw new Error('매체 파일 모드를 확인한다');
	return { path: relative(root, file), bytes: await readFile(file), mode: '100644' };
}

/** 원본 하나와 관계가 가리키는 메타 전부를 묶는다. 관계 폴더가 없는 구판 원본도 읽는다. */
async function relatedFiles(contentRoot: string, sha: string): Promise<MediaFileJson[]> {
	const original = storeHash(sha);
	const folder = derivedDir(contentRoot, original);
	const meta = new Set([sha]);
	const files: MediaFileJson[] = [];
	const entries = await readdir(folder, { withFileTypes: true }).catch((error: unknown) => {
		if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return [];
		throw error;
	});
	for (const entry of entries) {
		const relation = readRelationName(entry.name);
		if (!entry.isFile() || relation instanceof InvalidDerived) throw new Error('매체 관계 파일을 확인한다');
		files.push(await metadataFile(contentRoot, join(folder, entry.name)));
		meta.add(relation.hash.hex);
	}
	for (const hash of meta) files.push(await metadataFile(contentRoot, metaFile(contentRoot, storeHash(hash))));
	return files;
}

/** 덱과 참고 항목이 공유한 원본은 한 번만 검사하고 진단은 각각의 사용처로 돌려준다. */
export async function checkContentMedia(
	roots: { contentRoot: string; hubRoot: string }, decks: DeckMediaJson, library: Library, ports: { readCheckout: ReadCheckout }
) {
	const issues: Issue[] = library.ok ? [] : [...library.issues];
	const uses = new Map<string, Use[]>();
	/** 매체를 한 번만 읽더라도 어느 파일에서 고칠지 잃지 않는다. */
	function add(hash: string, kind: Use['kind'], file: string, path: string) {
		const locations = uses.get(hash) ?? [];
		locations.push({ kind, at: { file, path } });
		uses.set(hash, locations);
	}
	for (const deck of decks.decks) {
		for (const { sha256, segment } of deck.media) add(sha256, 'deck', `decks/${deck.id}/deck.json`, segment ?? '');
	}
	const items = library.ok ? library.value.items : [];
	for (const { id, media } of items) {
		media.forEach((ref, i) => add(ref.slice('media:'.length), 'item', `library/items/${id}.json`, `/media/${i}`));
	}
	const shelf = openMediaShelf(roots, ports);
	for (const [sha, locations] of uses) {
		try {
			// 전송과 같은 메타·관계 규칙을 먼저 적용한다. 역할이 같아도 이전 판을 빼지 않는다.
			const plan = mediaTransferPlan(await relatedFiles(roots.contentRoot, sha), [sha]);
			for (const object of plan) {
				if (!await shelf.verified(object.sha256, object)) {
					const source = sha === object.sha256;
					const message = (source ? '원본' : `media:${sha}의 파생본`) + ` media:${object.sha256}의 바이트·크기·형식을 확인한다`;
					for (const { at } of locations) issues.push({ ...at, rule: source ? 'media-missing' : 'media-derived-missing', message });
				} else if (isDocument(object.type)) {
					const message = `덱에서는 그림·영상만 쓸 수 있다. media:${object.sha256}`;
					for (const { kind, at } of locations) {
						if (kind === 'deck') issues.push({ ...at, rule: 'media-format', message });
					}
				}
			}
		} catch {
			for (const { at } of locations) issues.push({
				...at, rule: 'media-missing', message: `media:${sha}의 메타와 파생본 관계를 확인한다`
			});
		}
	}
	return {
		issues, items: items.length, media: uses.size, decks: decks.decks.length,
		unreadable: decks.unreadable, missing: [], derived: []
	};
}
