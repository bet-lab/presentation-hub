/** 목록에서만 요청을 남긴 판의 파일을 찾는다. 읽지 못한 과거를 지금 판으로 대신하지 않는다. */
import { readBlobs } from '../../platform/git-blobs.server.ts';
import { gitBytes, gitText } from '../../platform/git.server.ts';
import { bindCheckout } from './checkout.server.ts';
import { placeOf, type Place } from './deck-history.server.ts';
import { sameReviewPicture, type DeckSides } from './experiment-changes.wire.ts';
import { knownTree } from './objects.server.ts';
import type { JsonValue } from './ports.ts';
import { compareDisk } from './worktree.server.ts';
import { ObjectName } from './write.values.ts';

/** 덱 요청을 건드린 커밋과 과거 원문에만 한도를 쓴다. */
const RECENT = 512;
const BUDGET = 16 * 1024 * 1024;
const REQUESTS = ':(glob)decks/*/requests/*.json';
const oid = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** 합친 실험의 이력도 살핀다. 거뒀다가 되돌린 요청은 처음 추가한 때를 쓰고, 그대로 옮긴 파일은 새 요청으로 보지 않는다. */
async function additions({ root, head }: Place, paths: readonly string[]) {
	const commits = await gitBytes(root, [
		'--no-literal-pathspecs', 'rev-list', '--full-history', '--max-count=' + RECENT, head, '--', REQUESTS
	]);
	if (!commits.length) return [];
	const log = await gitBytes(root, [
		'--no-literal-pathspecs', 'diff-tree', '--stdin', '--root', '--name-only', '--diff-filter=A', '--find-renames=100%', '-r', '-z',
		'--', REQUESTS
	], { input: commits });
	const wanted = new Set(paths);
	const found = new Map<string, string>();
	let commit = '';
	for (const part of log.toString('utf8').split('\0')) {
		if (oid.test(part)) commit = part;
		else if (commit && wanted.has(part)) found.set(part, commit);
	}
	return [...found].flatMap(([file, version]) => {
		const deck = /^decks\/([a-z0-9-]+)\/requests\/[a-f0-9-]+\.json$/.exec(file)?.[1];
		return deck ? [{ file, deck, version, request: version + ':' + file, source: version + ':decks/' + deck + '/deck.json' }] : [];
	});
}

/** 커밋에 고정한 원문과 폴더를 한꺼번에 찾는다. 같은 원문은 한 번만 읽고, 폴더는 트리 이름만 견준다. */
async function bodies(root: string, keys: readonly string[]) {
	const input = keys.join('\n') + '\n';
	const rows = (await gitText(root, ['cat-file', '--batch-check'], { input })).split('\n');
	const names = new Map<string, string>();
	const trees = new Map<string, string | null>();
	const sizes = new Map<string, number>();
	let left = BUDGET;
	for (const [i, row] of rows.entries()) {
		const [name, type, raw] = row.split(' ');
		if (type === 'tree' && oid.test(name)) trees.set(keys[i], name);
		if (row === keys[i] + ' missing') trees.set(keys[i], null);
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
	return { trees, read: (key: string) => bytes.get(names.get(key) ?? '') };
}

/** 작업 파일을 읽는 명령과 실험에서는 아직 커밋하지 않은 장면·테마도 살핀다. Git 변환 필터를 거치지 않는다. */
async function changedFolders({ root, head }: Place, folders: Set<string>) {
	if (!folders.size) return new Set<string>();
	const [commonDir, gitDir, branch] = (await gitText(root, [
		'rev-parse', '--path-format=absolute', '--git-common-dir', '--absolute-git-dir', '--abbrev-ref', 'HEAD'
	])).split('\n');
	const site = await bindCheckout({ root, commonDir, gitDir, branch });
	const commit = ObjectName.parse(head, site.format);
	if (!commit) return null;
	const parent = (path: string) => path.split('/', 2).join('/');
	const tree = await knownTree(site, commit);
	const disk = await compareDisk(site, tree, tree, (path) => folders.has(parent(path)));
	if (!disk || disk.unsafe.length) return null;
	return new Set(disk.different.map(({ text }) => parent(text)));
}

/** 슬라이드를 그린 내용 장면과 공용 파일, 고른 테마만 견준다. 허브 장면과 커밋에 묶은 장면은 덱에 적힌 판으로 구분한다. */
function foldersOf(scene: string | undefined, theme: string, scenes: ReadonlyMap<string, string>) {
	if (!scene || !/^[a-z0-9-]+(?:@[a-f0-9]{40})?$/.test(scene) || !/^[a-z0-9-]+$/.test(theme)) return null;
	const folders = ['themes/' + theme];
	if (scene.includes('@')) return folders;
	const root = scenes.get(scene);
	if (!root) return null;
	if (root === 'content') folders.push('scenes/' + scene, 'scenes/_shared');
	return folders;
}

type DeckRead<Deck> = { ok: true; deck: Deck } | { ok: false };

/** 브랜치에 속한 요청과 그때의 덱, 현재 그림과의 대조 결과다. 이력이 없거나 얕은 사본도 현재 요청은 그대로 읽는다. */
export async function requestOrigins<Deck extends NonNullable<DeckSides['now']> & { id: string }>(
	place: { root: string; head?: string; folder?: boolean } | undefined, targets: readonly { file: string; segment: string }[],
	ports: {
		decode(file: string, bytes: Uint8Array): { ok: true; value: JsonValue } | { ok: false };
		readDeckShape(text: string, options: { id: string }): DeckRead<Deck>;
		current: readonly DeckRead<Deck>[];
		scenes: { ok: true; list: { scenes: readonly { id: string; root: 'hub' | 'content' }[] } } | { ok: false };
	}
) {
	if (!place?.head || !targets.length) return [];
	try {
		const site = place.head === 'HEAD' ? await placeOf(place.root) : { root: place.root, head: place.head };
		if (!site || !oid.test(site.head)) return [];
		// 얕은 경계에서 Git이 뿌리로 간주한 커밋은 실제로 요청이 생긴 판인지 모른다.
		if (await gitText(site.root, ['rev-parse', '--is-shallow-repository']) !== 'false') return [];
		const wanted = new Map(targets.map(({ file, segment }) => [file, segment]));
		const found = await additions(site, [...wanted.keys()]);
		if (!found.length) return [];
		const current = new Map<string, Deck>();
		for (const entry of ports.current) if (entry.ok) current.set(entry.deck.id, entry.deck);
		const scenes = new Map((ports.scenes.ok ? ports.scenes.list.scenes : []).map(({ id, root }) => [id, root]));
		const keys = new Set<string>(), folders = new Set<string>();
		const selected = found.flatMap((entry) => {
			const now = current.get(entry.deck), segment = wanted.get(entry.file);
			if (!now || !segment) return [];
			const scene = now.segments.find(({ id }) => id === segment)?.scene;
			const paths = foldersOf(scene, now.theme, scenes);
			keys.add(entry.request).add(entry.source);
			for (const path of paths ?? []) {
				folders.add(path);
				keys.add(entry.version + ':' + path).add(site.head + ':' + path);
			}
			return [{ ...entry, now, segment, paths }];
		});
		if (!selected.length) return [];
		const { read, trees } = await bodies(site.root, [...keys]);
		const dirty = place.folder ? await changedFolders(site, folders).catch(() => null) : new Set<string>();
		const decks = new Map<Uint8Array, ReturnType<typeof ports.readDeckShape>>();
		return selected.flatMap(({ file, deck, request, source, now, segment, paths, version }) => {
			const original = read(request), slide = read(source);
			if (!original || !slide) return [];
			const stored = ports.decode(file, original);
			const opened = decks.get(slide) ?? ports.readDeckShape(new TextDecoder().decode(slide), { id: deck });
			decks.set(slide, opened);
			if (!stored.ok || !opened.ok) return [];
			const origin = { file, request: stored.value, deck: opened.deck };
			if (!sameReviewPicture(segment, opened.deck, now)) return [{ ...origin, samePicture: false }];
			if (!paths || !dirty) return [origin];
			for (const path of paths) {
				const before = trees.get(version + ':' + path), after = trees.get(site.head + ':' + path);
				if (before === undefined || after === undefined || dirty.has(path)) return [origin];
				if (before !== after) return [{ ...origin, samePicture: false, changedCode: true }];
				if (!after && path.startsWith('scenes/') && path !== 'scenes/_shared') return [origin];
			}
			return [{ ...origin, samePicture: true }];
		});
	} catch {
		// 이 대조만 생략한다. 현재 덱과 기록한 자료의 대조, 파일과 상태 검사는 이력에 의존하지 않는다.
		return [];
	}
}
