/** 목록에서만 요청을 남긴 판의 파일을 찾는다. 읽지 못한 과거를 지금 판으로 대신하지 않는다. */
import { readBlobs } from '../../platform/git-blobs.server.ts';
import { gitBytes, gitText } from '../../platform/git.server.ts';
import { bindCheckout } from './checkout.server.ts';
import { placeOf, type Place } from './deck-history.server.ts';
import { elapsedBefore, sameReviewPicture, type DeckSides } from './experiment-changes.wire.ts';
import { knownTree } from './objects.server.ts';
import type { JsonValue } from './ports.ts';
import { pictureInput, sceneInputs } from './request-inputs.server.ts';
import { compareDisk } from './worktree.server.ts';
import { ObjectName } from './write.values.ts';

/** 덱 요청을 건드린 커밋과 과거 원문에만 한도를 쓴다. */
const RECENT = 512;
const BUDGET = 16 * 1024 * 1024;
const REQUESTS = ':(glob)decks/*/requests/*.json';
const oid = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** 합친 실험의 이력도 살핀다. 거뒀다가 되돌린 요청은 처음 추가한 때를 쓰고, 그대로 옮긴 파일은 새 요청으로 보지 않는다. */
async function additions({ root, head }: Place, paths: readonly string[]) {
	const history = await gitText(root, [
		'--no-literal-pathspecs', 'rev-list', '--full-history', '--max-count=' + RECENT,
		'--no-commit-header', '--format=%H%x00%s', head, '--', REQUESTS
	]);
	if (!history) return [];
	const commits = new Map<string, string>();
	for (const line of history.split('\n')) {
		const [name, subject] = line.split('\0');
		if (!oid.test(name) || subject === undefined) return [];
		commits.set(name, subject);
	}
	const log = await gitBytes(root, [
		'--no-literal-pathspecs', 'diff-tree', '--stdin', '--root', '--name-status', '--diff-filter=AD', '--find-renames=100%', '-r', '-z',
		'--', REQUESTS
	], { input: [...commits.keys()].join('\n') + '\n' });
	const wanted = new Set(paths);
	const found = new Map<string, string>();
	let commit = '';
	const fields = log.toString('utf8').split('\0');
	for (let i = 0; i < fields.length; i++) {
		const part = fields[i];
		if (oid.test(part)) commit = part;
		else if (commit && (part === 'A' || part === 'D')) {
			const file = fields[++i];
			if (!wanted.has(file)) continue;
			// 가장 이른 기록이 삭제라면 복원 전의 추가를 찾지 못했다. 삭제까지 한도 밖이면 허브의 복원 기록이 단서다.
			const id = file.slice(file.lastIndexOf('/') + 1, -5);
			const restored = commits.get(commit) === '요청 거두기 되돌리기 ' + id;
			found.set(file, part === 'D' || restored ? '' : commit);
		}
	}
	return [...found].flatMap(([file, version]) => {
		const deck = /^decks\/([a-z0-9-]+)\/requests\/[a-f0-9-]+\.json$/.exec(file)?.[1];
		return deck && version ? [{ file, deck, version, request: version + ':' + file, source: version + ':decks/' + deck + '/deck.json' }] : [];
	});
}

/** 커밋에 고정한 요청과 덱을 한꺼번에 찾는다. 같은 원문은 한 번만 읽고 남은 한도를 장면 원문에 쓴다. */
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
	return { left, read: (key: string) => bytes.get(names.get(key) ?? '') };
}

/** 요청을 남긴 판마다 지금 판과 다른 경로만 한 명령으로 얻는다. 파일 이동은 옛 자리와 새 자리 모두에 닿는다. */
async function changes({ root, head }: Place, versions: Set<string>) {
	const changed = new Map<string, Set<string>>();
	versions.delete(head);
	if (!versions.size) return changed;
	const input = [...versions].map((version) => version + ' ' + head + '\n').join('');
	const log = await gitBytes(root, [
		'diff-tree', '--stdin', '--no-renames', '-r', '-z', '--name-only', '--', 'scenes', 'themes'
	], { input });
	let paths: Set<string> | undefined;
	for (const field of new TextDecoder('utf-8', { fatal: true }).decode(log).split('\0')) {
		if (!field) continue;
		if (versions.has(field)) {
			paths = new Set();
			changed.set(field, paths);
			continue;
		}
		if (!paths) throw new Error('그림의 변경 경로를 읽을 수 없습니다.');
		const key = pictureInput(field);
		if (key) paths.add(key);
	}
	return changed;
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
	const tree = await knownTree(site, commit);
	const disk = await compareDisk(site, tree, tree, (path) => folders.has(pictureInput(path)));
	if (!disk || disk.unsafe.length) return null;
	return new Set(disk.different.map(({ text }) => pictureInput(text)));
}

/** 같은 part에서 이동 시간을 생략한 앞 구간은 그 장면의 기본값이 지금 그림의 기준 시각에 들어간다. */
function foldersOf(deck: NonNullable<DeckSides['now']>, segment: string, scenes: ReadonlyMap<string, string>) {
	const index = deck.segments.findIndex(({ id }) => id === segment);
	if (index < 0 || !/^[a-z0-9-]+$/.test(deck.theme)) return null;
	const folders = new Set(['themes/' + deck.theme]);
	const earlier = Object.keys(elapsedBefore(deck, index)?.defaults ?? {});
	for (const scene of [deck.segments[index].scene, ...earlier]) {
		if (!/^[a-z0-9-]+(?:@[a-f0-9]{40})?$/.test(scene)) return null;
		if (scene.includes('@')) continue;
		const root = scenes.get(scene);
		if (!root) return null;
		if (root === 'content') folders.add('scenes/' + scene).add('scenes/_shared');
	}
	return [...folders];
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
			const paths = foldersOf(now, segment, scenes);
			keys.add(entry.request).add(entry.source);
			for (const path of paths ?? []) folders.add(path);
			return [{ ...entry, now, segment, paths }];
		});
		if (!selected.length) return [];
		const [{ read, left }, changed] = await Promise.all([
			bodies(site.root, [...keys]), changes(site, new Set(selected.map(({ version }) => version)))
		]);
		// 두 판 사이에 장면 변경이 없으면 커밋 원문을 열 필요도 없다. 작업 폴더에서는 바깥 부품도 찾아봐야 한다.
		const scan = place.folder || [...changed.values()].some((paths) => [...paths].some((path) => path.startsWith('scenes/')));
		const inputs = scan ? await sceneInputs(site, folders, left) : (paths: string[]) => paths;
		const resolved = selected.map((entry) => ({ ...entry, paths: entry.paths && inputs(entry.paths) }));
		const used = new Set(resolved.flatMap(({ paths }) => paths ?? []));
		const dirty = place.folder ? await changedFolders(site, used).catch(() => null) : new Set<string>();
		const decks = new Map<Uint8Array, ReturnType<typeof ports.readDeckShape>>();
		return resolved.flatMap(({ file, deck, request, source, now, segment, paths, version }) => {
			const original = read(request), slide = read(source);
			if (!original || !slide) return [];
			const stored = ports.decode(file, original);
			const opened = decks.get(slide) ?? ports.readDeckShape(new TextDecoder().decode(slide), { id: deck });
			decks.set(slide, opened);
			if (!stored.ok || !opened.ok) return [];
			const origin = { file, request: stored.value, deck: opened.deck };
			if (!sameReviewPicture(segment, opened.deck, now)) return [{ ...origin, samePicture: false }];
			if (!paths || !dirty || paths.some((path) => dirty.has(path))) return [origin];
			if (paths.some((path) => changed.get(version)?.has(path))) return [{ ...origin, samePicture: false, changedCode: true }];
			return [{ ...origin, samePicture: true }];
		});
	} catch {
		// 이 대조만 생략한다. 현재 덱과 기록한 자료의 대조, 파일과 상태 검사는 이력에 의존하지 않는다.
		return [];
	}
}
