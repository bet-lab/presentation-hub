/** 목록에서만 요청을 남긴 판의 파일을 찾는다. 읽지 못한 과거를 지금 판으로 대신하지 않는다. */
import { readBlobs } from '../../platform/git-blobs.server.ts';
import { gitBytes, gitText } from '../../platform/git.server.ts';
import { placeOf, type Place } from './deck-history.server.ts';
import type { JsonValue } from './ports.ts';

/** 긴 이력을 가진 폴더에서도 조회 한 번의 탐색과 과거 원문 읽기 양을 제한한다. */
const RECENT = 512;
const BUDGET = 16 * 1024 * 1024;
const oid = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** 한 번의 순회로 후보 경로의 생성 커밋을 찾는다. 같은 경로·시각과 대상을 대조하는 일은 요청 판독기가 맡는다. */
async function additions({ root, head }: Place, paths: readonly string[]) {
	const commits = await gitBytes(root, ['rev-list', '--max-count=' + RECENT, head]);
	const log = await gitBytes(root, [
		'--no-literal-pathspecs', 'diff-tree', '--stdin', '--root', '--name-only', '--diff-filter=A', '--no-renames', '-r', '-z',
		'--', ':(glob)decks/*/requests/*.json'
	], { input: commits });
	const wanted = new Set(paths);
	const found = new Map<string, string>();
	let commit = '';
	for (const part of log.toString('utf8').split('\0')) {
		if (oid.test(part)) commit = part;
		else if (commit && wanted.has(part) && !found.has(part)) found.set(part, commit);
	}
	return [...found].flatMap(([file, version]) => {
		const deck = /^decks\/([a-z0-9-]+)\/requests\/[a-f0-9-]+\.json$/.exec(file)?.[1];
		return deck ? [{ file, deck, request: version + ':' + file, source: version + ':decks/' + deck + '/deck.json' }] : [];
	});
}

/** 커밋에 고정한 경로를 한꺼번에 해석한다. 같은 원문은 여러 요청이 공유한다. */
async function bodies(root: string, keys: readonly string[]) {
	const input = keys.join('\n') + '\n';
	const rows = (await gitText(root, ['cat-file', '--batch-check'], { input })).split('\n');
	const names = new Map<string, string>();
	const sizes = new Map<string, number>();
	let left = BUDGET;
	for (const [i, row] of rows.entries()) {
		const [name, type, raw] = row.split(' ');
		const size = Number(raw);
		if (type !== 'blob' || !oid.test(name) || !Number.isSafeInteger(size) || size < 0) continue;
		if (!sizes.has(name)) {
			if (size > left) continue;
			left -= size;
			sizes.set(name, size);
		}
		names.set(keys[i], name);
	}
	const bytes = new Map<string, Uint8Array>();
	for await (const batch of readBlobs(root, [...sizes].map(([oid, size]) => ({ oid, size })))) {
		for (const [entry, content] of batch) bytes.set(entry.oid, content);
	}
	return (key: string) => bytes.get(names.get(key) ?? '');
}

/** 브랜치에 속한 요청 원문과 같은 커밋의 덱을 함께 준다. 이력이 없거나 얕은 사본도 현재 요청은 그대로 읽는다. */
export async function requestOrigins<Deck>(
	place: { root: string; head?: string } | undefined, paths: readonly string[],
	ports: {
		decode(file: string, bytes: Uint8Array): { ok: true; value: JsonValue } | { ok: false };
		readDeckShape(text: string, options: { id: string }): { ok: true; deck: Deck } | { ok: false };
	}
) {
	if (!place?.head || !paths.length) return [];
	try {
		const site = place.head === 'HEAD' ? await placeOf(place.root) : { root: place.root, head: place.head };
		if (!site || !oid.test(site.head)) return [];
		const found = await additions(site, paths);
		if (!found.length) return [];
		const read = await bodies(site.root, [...new Set(found.flatMap(({ request, source }) => [request, source]))]);
		const decks = new Map<Uint8Array, ReturnType<typeof ports.readDeckShape>>();
		return found.flatMap(({ file, deck, request, source }) => {
			const original = read(request), slide = read(source);
			if (!original || !slide) return [];
			const stored = ports.decode(file, original);
			const opened = decks.get(slide) ?? ports.readDeckShape(new TextDecoder().decode(slide), { id: deck });
			decks.set(slide, opened);
			return stored.ok && opened.ok ? [{ file, request: stored.value, deck: opened.deck }] : [];
		});
	} catch {
		// 이 대조만 생략한다. 현재 덱과 기록한 자료의 대조, 파일과 상태 검사는 이력에 의존하지 않는다.
		return [];
	}
}
