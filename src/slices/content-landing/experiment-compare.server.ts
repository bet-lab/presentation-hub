/** 조상·라이브·실험의 세 커밋을 견준다. 객체만 읽으므로 쓰기 차례 밖에서 돌아도 되고, 저장과 겹쳐도 같은 답이 나온다. */
import { readBlobs, sizedBlobs } from '../../platform/git-blobs.server.ts';
import { gitBytes, gitText } from '../../platform/git.server.ts';
import { deckChange, mismatched, type DeckChange } from './experiment-changes.wire.ts';
import { mergeCommits } from './land-merge.server.ts';
import type { ReviewDeck, ReviewPorts } from './ports.ts';
import { decode } from './write-request.server.ts';

type File = { mode: string; oid: string };
type Change = { before: File | null; after: File | null };
type Commits = { live: string; head: string };
export type Comparison = {
	base: string;
	decks: DeckChange[];
	outside: string[];
	/** 자동으로 합칠 수 없을 때 까닭이 된 파일이다. 합칠 수 있거나 합쳐 보지 않았으면 null이다. */
	conflict: string[] | null;
};

/** 이보다 큰 덱 파일은 읽지 않는다. 화면에서 저장할 수 있는 덱은 이것의 16분의 1이다. */
const DECK_LIMIT = 8 * 1024 * 1024;
const deckFile = (id: string) => 'decks/' + id + '/deck.json';
const deckId = (path: string) => /^decks\/([^/]+)\/deck\.json$/.exec(path)?.[1];
const sameFile = (a: File | null, b: File | null) => a?.oid === b?.oid && a?.mode === b?.mode;

/** 링크와 서브모듈도 이름과 모드로만 견준다. 덱으로 읽는 것은 일반 파일뿐이다. */
const regular = (file: File | null) => file && (file.mode === '100644' || file.mode === '100755') ? file : null;

/** 이름은 견주고 보이기만 하고 파일을 여는 데 쓰지 않는다. UTF-8이 아닌 이름이 있어도 멈추지 않는다. */
const lines = (output: Buffer) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(output).split('\0').slice(0, -1);

async function changesOf(root: string, from: string, to: string): Promise<Map<string, Change>> {
	const output = lines(await gitBytes(root, ['diff-tree', '-r', '--raw', '--no-abbrev', '--no-renames', '-z', from, to]));
	const changes = new Map<string, Change>();
	for (let i = 0; i < output.length; i += 2) {
		const [mode, nextMode, oid, next] = output[i].slice(1).split(' ');
		const file = (mode: string, oid: string) => mode === '000000' ? null : { mode, oid };
		changes.set(output[i + 1], { before: file(mode, oid), after: file(nextMode, next) });
	}
	return changes;
}

/** 장면이나 테마가 바뀌면 덱 파일이 그대로인 덱에도 닿는다. */
async function deckFiles(root: string, commit: string, only: string[]): Promise<Map<string, File>> {
	const files = new Map<string, File>();
	for (const line of lines(await gitBytes(root, ['ls-tree', '-r', '-z', '--full-tree', commit, '--', ...only]))) {
		const tab = line.indexOf('\t');
		const [mode, , oid] = line.slice(0, tab).split(' ');
		const id = deckId(line.slice(tab + 1));
		if (id) files.set(id, { mode, oid });
	}
	return files;
}

/** 이력이 이어지지 않으면 아무 파일도 없는 트리를 조상으로 본다. */
async function related(root: string, { live, head }: Commits) {
	try {
		return { base: await gitText(root, ['merge-base', live, head]), joined: true };
	} catch (error) {
		if (!(error instanceof Error && 'code' in error && error.code === 1)) throw error;
		return { base: await gitText(root, ['hash-object', '-t', 'tree', '--stdin'], { input: '' }), joined: false };
	}
}

/** 이력이 이어지지 않으면 빈 트리의 이름이다. */
export const ancestorOf = async (root: string, commits: Commits) => (await related(root, commits)).base;

/** 같은 원문은 한 번만 읽는다. 읽을 수 없는 덱 하나가 다른 덱을 막지 않는다. */
async function openDecks(root: string, files: readonly (File | null)[], ports: Pick<ReviewPorts, 'deck'>) {
	const names = [...new Set(files.flatMap((file) => regular(file)?.oid ?? []))];
	const texts = new Map<string, string | null>();
	const small = (await sizedBlobs(root, names)).filter(({ size }) => size <= DECK_LIMIT);
	for await (const batch of readBlobs(root, small)) {
		for (const [{ oid }, bytes] of batch) texts.set(oid, decode(bytes));
	}
	const text = (file: File | null) => regular(file) && file ? texts.get(file.oid) ?? null : null;
	const deck = (file: File | null, id: string): ReviewDeck | null => {
		const source = text(file);
		return source === null ? null : ports.deck(source, id);
	};
	return { text, deck };
}

/** 한 커밋에서 고른 덱을 읽는다. 없거나 읽을 수 없는 덱은 빠진다. */
export async function decksAt(root: string, commit: string, ids: readonly string[], ports: Pick<ReviewPorts, 'deck'>) {
	const files = await deckFiles(root, commit, ids.map(deckFile));
	const opened = await openDecks(root, [...files.values()], ports);
	return new Map([...files].flatMap(([id, file]) => {
		const deck = opened.deck(file, id);
		return deck ? [[id, { deck, text: opened.text(file) ?? '' }] as const] : [];
	}));
}

/** 어느 장면이 쓰는지 모르는 경로는 null이고, 그때는 장면의 폴더로만 가린다. */
export type SceneUse = (paths: readonly string[]) => Promise<(string[] | null)[]>;

/** 매체의 메타와 관계는 그 원본을 쓰는 덱과 이어진다. */
const mediaHash = (path: string) => /^media\/(?:derived|(?:meta|objects)\/[0-9a-f]{2})\/([0-9a-f]{64})/.exec(path)?.[1];

/** 구간의 그림을 정하는 파일이다. */
const drawn = (path: string) => !!deckId(path) || /^(?:scenes|themes)\//.test(path);

/** 합쳐 본 커밋에서 바뀐 파일이다. 한쪽만 나아갔으면 그쪽이 곧 결과라 null이고, 합칠 수 없으면 false다. */
async function tryMerge(root: string, base: string, { live, head }: Commits) {
	if (base === live || base === head) return null;
	const { commit } = await mergeCommits({ root, ours: live, theirs: head });
	return commit !== null && changesOf(root, base, commit);
}

/** side가 바꾼 파일 가운데 other와 결과가 다른 것이다. */
const apartFrom = (side: Map<string, Change>, other: Map<string, Change>) => [...side].filter(([path, { after }]) => {
	const against = other.get(path);
	return !against || !sameFile(against.after, after);
}).map(([path]) => path);

/** trial이면 반영과 같은 방법으로 합쳐 보고 그 덱까지 읽는다. */
export async function compareCommits(
	root: string, commits: Commits, ports: ReviewPorts, { use, trial }: { use: SceneUse; trial: boolean }
): Promise<Comparison> {
	const { base, joined } = await related(root, commits);
	const [ours, theirs, merged] = await Promise.all([
		changesOf(root, base, commits.head), changesOf(root, base, commits.live), trial ? tryMerge(root, base, commits) : null
	]);
	const [apart, lone] = [apartFrom(ours, theirs), apartFrom(theirs, ours)];
	const crossed = new Set(apart.filter((path) => theirs.has(path)));
	/** 합쳐 본 커밋의 파일이다. 거기서 바뀌지 않았으면 조상의 것이다. */
	const result = (path: string) => {
		const change = merged ? merged.get(path) : undefined;
		return change ? change.after : (ours.get(path) ?? theirs.get(path))?.before ?? null;
	};
	const broken = merged === false ? [...crossed] : [];
	if (merged) {
		// 이름을 바꾼 파일에는 Git이 다른 쪽의 변경을 이어 붙인다. 한쪽만 바꾼 파일도 그쪽과 같은지 본다.
		for (const path of new Set([...ours.keys(), ...theirs.keys(), ...merged.keys()])) {
			const side = ours.get(path) ?? theirs.get(path);
			if (drawn(path) && !crossed.has(path) && !sameFile(result(path), side?.after ?? null)) broken.push(path);
		}
	}

	const paths = [...new Set([...apart, ...lone])];
	const sources = paths.filter((path) => path.startsWith('scenes/'));
	const owners = await use(sources);
	const scenes = new Map(sources.map((path, i) => [path, owners[i] ?? [path.split('/')[1]]]));
	const themes = new Map(paths.flatMap((path) => {
		const id = /^themes\/([^/]+)\//.exec(path)?.[1];
		return id ? [[path, [id]]] : [];
	}));
	const reach = (owned: Map<string, string[]>) => {
		const [own, other] = [apart, lone].map((paths) => new Set(paths.flatMap((path) => owned.get(path) ?? [])));
		return new Map([...own].map((id) => [id, other.has(id)]));
	};
	const touched = { scenes: reach(scenes), themes: reach(themes) };
	const all = touched.scenes.size || touched.themes.size ? await deckFiles(root, commits.head, ['decks']) : new Map<string, File>();
	const ids = new Set([...all.keys(), ...apart.flatMap((path) => deckId(path) ?? [])]);
	const sides = [...ids].sort().map((id) => {
		const [own, other] = [ours.get(deckFile(id)), theirs.get(deckFile(id))];
		const before = own ? own.before : other ? other.before : all.get(id) ?? null;
		// 한쪽만 바꾼 덱은 위에서 파일로 견줬다.
		const mixed = !!merged && crossed.has(deckFile(id));
		return {
			id, base: before, now: other ? other.after : before, next: own ? own.after : before,
			mixed, merged: mixed ? result(deckFile(id)) : null
		};
	});

	const opened = await openDecks(root, sides.flatMap(({ base, now, next, merged }) => [base, now, next, merged]), ports);
	const decks: DeckChange[] = [];
	const reached = { scenes: new Set<string>(), themes: new Set<string>() };
	const texts: string[] = [];
	for (const { id, mixed, ...files } of sides) {
		const [base, now, next, both] = [files.base, files.now, files.next, files.merged].map((file) => opened.deck(file, id));
		const readable = both !== null || files.merged === null;
		if (!readable) broken.push(deckFile(id));
		const found = deckChange(
			{ id, files: { base: files.base !== null, next: files.next !== null }, base, now, next }, touched, ports.difference,
			mixed && readable ? mismatched({ base, now, next }, both) : undefined
		);
		if (!found) continue;
		decks.push(found);
		for (const { now, next } of found.segments) for (const side of [now, next]) if (side) reached.scenes.add(side.segment.scene);
		if (next) reached.themes.add(next.theme);
		texts.push(opened.text(files.next) ?? '');
	}

	const listed = new Set(decks.map(({ id }) => id));
	const tied = (path: string) => {
		const [id, hash, theme] = [deckId(path), mediaHash(path), themes.get(path)];
		if (id) return listed.has(id);
		if (hash) return texts.some((text) => text.includes('media:' + hash));
		if (theme) return theme.some((id) => reached.themes.has(id));
		return !!scenes.get(path)?.some((scene) => reached.scenes.has(scene));
	};
	return {
		base: joined ? base : '', decks, outside: apart.filter((path) => !tied(path)).sort(),
		conflict: merged === false || broken.length ? broken.sort() : null
	};
}

/** 막는 까닭에 적을 덱 설정과 구간이다. 화면처럼 덱의 제목과 구간 번호로 부른다. */
export const crossedNames = (decks: readonly DeckChange[]) => decks.flatMap(({ title, both, segments }) => {
	const crossed = segments.filter(({ both }) => both).map(({ now, next }) => {
		const side = next ?? now;
		return '「' + title + '」' + (side ? ' ' + side.number + '번' : '');
	});
	return both ? ['「' + title + '」 덱 설정', ...crossed] : crossed;
});
