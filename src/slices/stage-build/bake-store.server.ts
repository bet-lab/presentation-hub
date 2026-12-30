import { createHash, randomUUID } from 'node:crypto';
import { constants, createReadStream, lstatSync, readlinkSync, realpathSync, renameSync, symlinkSync, type BigIntStats } from 'node:fs';
import { lstat, mkdir, open, readdir, readFile, readlink, realpath, rename, rmdir, symlink, unlink, writeFile } from 'node:fs/promises';
import { join, sep } from 'node:path';
import * as v from 'valibot';
import { resolveDataDir } from '../../platform/settings.server.ts';
import { beginBakeWork, beginBakeWriter, finishBakeWriters, recoverBakeWork } from './bake-recovery.server.ts';
import { publicationAvailable, withPublicationLock } from './bake-publish-lock.server.ts';
import { checkSource, outsideSources } from './bake-output.server.ts';
import type { SlicedFile } from './zip-without-notes.server.ts';

// 비교기와 독립적으로 읽는 보관 형식. 쓰는 쪽과 재시작 때 읽는 쪽이 같은 검사를 거친다.
const Name = v.pipe(v.string(), v.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/));
const Text = v.pipe(v.string(), v.nonEmpty());
const Hash = v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/));
const Count = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const Channel = v.pipe(Count, v.maxValue(255));
const Format = v.picklist(['hub', 'inline', 'folder']);
const Comparison = v.strictObject({
	ok: v.boolean(),
	version: v.strictObject({ engine: v.picklist(['chromium', 'webkit']), browser: Text, comparator: Text }),
	checks: v.array(v.strictObject({
		format: Format, stop: Count, segmentId: Text, phase: v.picklist(['repaint', 'compare']), pixels: Count, channel: Channel
	})),
	failures: v.array(v.strictObject({
		format: Format, stop: v.nullable(Count), segmentId: v.nullable(Text),
		phase: v.picklist(['repaint', 'compare', 'archive', 'archive-io', 'open', 'count', 'ready', 'request', 'media', 'font', 'capture']),
		message: Text, pixels: v.nullable(Count), channel: v.nullable(Channel), evidence: v.nullable(Text)
	}))
});
const Result = v.strictObject({
	htmlHash: v.nullable(Hash), zipHash: Hash,
	verdict: v.strictObject({ hasPlaceholder: v.boolean(), comparison: Comparison })
});
const Completion = v.strictObject({
	schema: v.picklist([1, 2]), id: Name, inputHash: Text, segmentIds: v.pipe(v.array(Text), v.nonEmpty()),
	// verdict는 마지막 게시자의 판정이다. 같은 출력을 대조한 다른 검증기의 판정만 함께 보관한다.
	otherComparisons: v.optional(v.array(Comparison)),
	...Result.entries
});

export type BakeComparisonJson = v.InferOutput<typeof Comparison>;
export type BakeResultJson = v.InferOutput<typeof Result>;
export type BakeCompletionJson = v.InferOutput<typeof Completion>;
export type BakeStoreInput = {
	hubRoot: string;
	contentRoot: string;
	cacheDir: string;
	dataDir: string;
	sources: readonly string[];
	id: string;
	inputHash: string;
	segmentIds: readonly string[];
	hasPlaceholder: boolean;
	version: BakeComparisonJson['version'];
	/** 교체한 링크의 상태를 정리 작업보다 먼저 기록한다. */
	onPublish?(): void;
	/** 입력 변경과 게시 잠금 경합을 구분해 큐에서 대기 간격을 유지한다. */
	onBusy?(): void;
};

const versionKey = ({ engine, browser, comparator }: BakeComparisonJson['version']) => JSON.stringify([engine, browser, comparator]);
const comparisons = (record: BakeCompletionJson) => [record.verdict.comparison, ...(record.otherComparisons ?? [])];

/** 비교가 중간에 실패하면 검사가 일부만 남을 수 있다. 통과는 허브와 모든 출력의 다시 그리기, 출력마다 허브 대조를 요구한다. */
function validComparison({ segmentIds, htmlHash }: BakeCompletionJson, { ok, checks, failures }: BakeComparisonJson): boolean {
	if (ok !== (failures.length === 0)) return false;
	if (htmlHash === null && failures.some(({ format }) => format === 'inline')) return false;
	const seen = new Set<string>();
	for (const { format, stop, segmentId, phase, pixels, channel } of checks) {
		if (htmlHash === null && format === 'inline') return false;
		const key = `${stop}/${format}/${phase}`;
		if (segmentIds[stop] !== segmentId || seen.has(key) || (phase === 'compare' && format === 'hub')) return false;
		seen.add(key);
		if (ok && (phase === 'compare' ? pixels !== 0 || channel !== 0 : pixels > 128 || channel > 4)) return false;
	}
	if (ok && seen.size !== (htmlHash === null ? 3 : 5) * segmentIds.length) return false;
	for (const { stop, segmentId } of failures) {
		if (stop === null ? segmentId !== null : segmentIds[stop] !== segmentId) return false;
	}
	return true;
}

export function parseBakeCompletion(raw: unknown): BakeCompletionJson | null {
	const parsed = v.safeParse(Completion, raw);
	if (!parsed.success) return null;
	// 판 1은 두 파일, 판 2는 HTML 크기 한도를 넘겨 ZIP만 만든 기록이다. 옛 허브는 판 2를 복원하지 않는다.
	if ((parsed.output.schema === 2) !== (parsed.output.htmlHash === null)) return null;
	const versions = new Set<string>();
	for (const comparison of comparisons(parsed.output)) {
		const key = versionKey(comparison.version);
		if (versions.has(key) || !validComparison(parsed.output, comparison)) return null;
		versions.add(key);
	}
	return parsed.output;
}

function sameInput(input: BakeStoreInput, record: BakeCompletionJson): boolean {
	const { id, inputHash, segmentIds, verdict: { hasPlaceholder } } = record;
	return input.id === id && input.inputHash === inputHash && input.hasPlaceholder === hasPlaceholder
		&& input.segmentIds.length === segmentIds.length && segmentIds.every((id, i) => id === input.segmentIds[i]);
}

const digest = (bytes: string | Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const missing = (error: unknown) => error instanceof Error && 'code' in error && error.code === 'ENOENT';
const entry = (path: string) => lstat(path).catch((error: unknown) => {
	if (missing(error)) return null;
	throw error;
});

async function fileHash(path: string): Promise<string | null> {
	const file = await entry(path);
	if (!file?.isFile() || file.nlink !== 1 || !file.size) return null;
	const hash = createHash('sha256');
	for await (const bytes of createReadStream(path)) hash.update(bytes);
	return hash.digest('hex');
}

async function intact(dir: string, record: Pick<BakeResultJson, 'htmlHash' | 'zipHash'>): Promise<boolean> {
	const html = join(dir, 'deck.html');
	if (record.htmlHash === null ? await entry(html) !== null : await fileHash(html) !== record.htmlHash) return false;
	return await fileHash(join(dir, 'deck.zip')) === record.zipHash;
}

// latest 와 last-passed 는 각각 .current 안의 같은 이름을 가리킨다. 교체하는 링크는 .current 하나뿐이다.
// 한 판은 latest/ 아래의 출력과 완료 기록, 통과본이 있으면 그 판의 latest/ 를 가리키는 last-passed 링크다.
type Shelf = { dir: string; prefix: string };
const aliases = ['latest', 'last-passed'];
const pair = ['deck.html', 'deck.zip'];
const files = [...pair, 'completion.json'];

/** 보관본의 소유자는 같은 데이터 경로에서도 허브·내용 경로와 덱별로 구분한다. */
function prefixOf(hubRoot: string, contentRoot: string, id: string): string {
	return `.bake-${digest(JSON.stringify([hubRoot, contentRoot, id]))}-`;
}

// join은 링크 뒤의 ..를 먼저 접으므로 실제 데이터 폴더를 구한 뒤 덱 경로를 잇는다.
const shelfDir = (dataDir: string, id: string) => join(resolveDataDir(dataDir), 'bakes', id);

/** 원본과 캐시를 벗어난 실제 보관 폴더만 만들고 소유자를 고정한다. */
async function shelf(input: BakeStoreInput, create = true): Promise<Shelf> {
	const { hubRoot, contentRoot, cacheDir, dataDir, id } = input;
	if (!v.is(Name, id)) throw new Error('보관할 덱 id 가 잘못됐다');
	const protectedPaths = [hubRoot, contentRoot, cacheDir, ...input.sources];
	const dir = shelfDir(dataDir, id);
	// 중간 링크가 소스를 거쳤는지 지정 경로로 확인한다. 재확인 중에는 다른 저장소를 만들지 않는다.
	const data = await outsideSources(dataDir, protectedPaths, undefined, create);
	const bakes = join(data, 'bakes');
	if (join(bakes, id) !== dir) throw new Error('데이터 폴더가 바뀌었다');
	for (const path of [bakes, dir]) {
		checkSource(path, protectedPaths);
		if (create && !await entry(path)) await mkdir(path, { recursive: true, mode: 0o700 });
		if (!(await lstat(path)).isDirectory() || await realpath(path) !== path) throw new Error(`보관 폴더가 바뀌었다: ${path}`);
	}
	// 소스 파일이 링크로 이 덱의 포인터나 보관본 안을 가리킬 수도 있다.
	for (const path of protectedPaths) checkSource(path, [dir]);
	return { dir, prefix: prefixOf(hubRoot, contentRoot, id) };
}

function owned({ prefix }: Shelf, name: string): boolean {
	return name.startsWith(prefix) && /^[0-9a-f-]{36}-[0-9a-f]{64}$/.test(name.slice(prefix.length));
}

async function link(path: string): Promise<string | null> {
	const stat = await entry(path);
	if (!stat) return null;
	if (!stat.isSymbolicLink()) throw new Error(`다른 파일이 보관 링크 자리에 있다: ${path}`);
	return readlink(path);
}

// 교체 직전에 이전 링크와 대조할 때도 쓴다. 링크가 아닌 파일은 절대로 덮지 않는다.
function current(home: Shelf): string | null {
	try {
		const name = readlinkSync(join(home.dir, '.current'));
		if (!owned(home, name)) throw new Error('다른 허브 또는 알 수 없는 보관본이다');
		return name;
	} catch (error) {
		if (missing(error)) return null;
		throw error;
	}
}

const statStamp = (file: BigIntStats) => [file.dev, file.ino, file.mode, file.nlink, file.size, file.mtimeNs, file.ctimeNs].join(':');

/** 파일 본문은 복원 때만 읽는다. 링크는 따라가지 않고 같은 크기의 덮어쓰기와 이름 교체도 가려낸다. */
function fileStamp(path: string): string {
	const file = lstatSync(path, { bigint: true, throwIfNoEntry: false });
	return file ? statStamp(file) : '';
}

/** 허브가 소유한 판만 내려간다. 검사 중이거나 다른 프로세스가 쓰는 미게시 임시 파일의 변화는 빼고 본다. */
export function publicationStamp(
	{ dataDir, hubRoot, contentRoot }: Pick<BakeStoreInput, 'dataDir' | 'hubRoot' | 'contentRoot'>, id: string
): string {
	try {
		const dir = shelfDir(dataDir, id);
		const pointer = join(dir, '.current');
		const stamp = [fileStamp(pointer), ...aliases.map((alias) => fileStamp(join(dir, alias)))];
		if (stamp[0]) {
			const name = current({ dir, prefix: prefixOf(hubRoot, contentRoot, id) });
			if (!name) return '';
			const root = join(dir, name);
			const latest = join(root, 'latest');
			if (!lstatSync(root).isDirectory() || !lstatSync(latest).isDirectory()) return '';
			stamp.push(name, fileStamp(root), fileStamp(latest), fileStamp(join(root, 'last-passed')));
			for (const file of files) stamp.push(fileStamp(join(latest, file)));
		}
		return [dir, ...stamp].join('/');
	} catch {
		// 읽을 수 없는 동안에는 앞 판정을 쓸 수 없다. 복구되면 다시 다른 값이 된다.
		return '';
	}
}

/** 판정한 그 파일을 열어 start 부터 end 앞까지 읽는다. 링크는 따라가지 않고, 여는 사이에 바뀌었으면 한 바이트도 내지 않고, 읽는 사이에 잘렸으면 그 자리에서 끊는다. */
async function* judgedBytes(path: string, stamp: string, start: number, end: number): AsyncGenerator<Uint8Array> {
	if (start >= end) return;
	const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
	try {
		if (statStamp(await file.stat({ bigint: true })) !== stamp) throw new Error('구워 둔 파일이 여는 사이에 바뀌었다');
		let left = end - start;
		for await (const bytes of file.createReadStream({ start, end: end - 1, autoClose: false })) {
			left -= bytes.length;
			yield bytes;
		}
		if (left !== 0) throw new Error('구워 둔 파일이 읽는 사이에 잘렸다');
	} finally {
		await file.close();
	}
}

/**
 * 판정한 판(stamp)의 HTML 이나 ZIP 파일. 그 뒤 판이 바뀌었으면 null 이다. 파일은 slice 가 준 바이트를 읽기 시작할 때마다 열고 다시 대조한다.
 * 읽지 않고 버려도 열린 파일이 남지 않는다.
 */
export function publishedFile(
	o: Pick<BakeStoreInput, 'dataDir' | 'hubRoot' | 'contentRoot'>, id: string, stamp: string, format: 'html' | 'zip'
): SlicedFile | null {
	if (!v.is(Name, id) || !stamp) return null;
	try {
		const dir = shelfDir(o.dataDir, id);
		const name = current({ dir, prefix: prefixOf(o.hubRoot, o.contentRoot, id) });
		if (!name) return null;
		const path = join(dir, name, 'latest', `deck.${format}`);
		const file = lstatSync(path, { bigint: true });
		// 파일을 재고 나서 대조한다. 판의 서명에는 게시 링크와 이 파일이 들어 있어, 같으면 잰 것이 판정한 파일이다
		if (!file.isFile() || file.nlink !== 1n || realpathSync(path) !== path || publicationStamp(o, id) !== stamp) return null;
		return { size: Number(file.size), slice: (start, end) => judgedBytes(path, statStamp(file), start, end) };
	} catch {
		// 재는 사이에 판이 치워졌다
		return null;
	}
}

async function checkAliases(home: Shelf, create: boolean): Promise<boolean> {
	for (const alias of aliases) {
		const path = join(home.dir, alias);
		const target = join('.current', alias);
		const found = await link(path);
		if (found === null) {
			if (!create) return false;
			await symlink(target, path, 'dir');
		} else if (found !== target) throw new Error(`다른 링크가 보관 자리에 있다: ${path}`);
	}
	return true;
}

async function passedName(home: Shelf, name: string): Promise<string | null> {
	const root = join(home.dir, name);
	if (!(await entry(root))?.isDirectory()) return null;
	const target = await link(join(root, 'last-passed'));
	if (target === null) return null;
	if (target === 'latest') return name;
	const previous = target.split(sep)[1];
	if (!previous || !owned(home, previous) || target !== join('..', previous, 'latest')) throw new Error('통과본 링크가 잘못됐다');
	return previous;
}

async function readRecord(home: Shelf, name: string): Promise<BakeCompletionJson | null> {
	const root = join(home.dir, name);
	const dir = join(root, 'latest');
	const path = join(dir, 'completion.json');
	if (!(await entry(root))?.isDirectory() || !(await entry(dir))?.isDirectory() || !(await entry(path))?.isFile()) return null;
	const text = await readFile(path, 'utf8');
	if (!name.endsWith(digest(text))) return null;
	try {
		return parseBakeCompletion(JSON.parse(text));
	} catch (error) {
		if (error instanceof SyntaxError) return null;
		throw error;
	}
}

const passed = ({ verdict }: BakeCompletionJson) => verdict.comparison.ok && !verdict.hasPlaceholder;

/** 게시·통과 링크를 확인할 수 없으면 어떤 작업도 회수하지 않는다. */
async function reserved(home: Shelf): Promise<Set<string>> {
	const name = current(home);
	const hasLinks = aliases.some((alias) => lstatSync(join(home.dir, alias), { throwIfNoEntry: false }));
	if ((name || hasLinks) && !await checkAliases(home, false)) throw new Error('게시 링크를 확인할 수 없다');
	const keep = new Set<string>();
	if (name) {
		keep.add(name);
		const retained = await passedName(home, name);
		if (retained) keep.add(retained);
		for (const version of keep) {
			const dir = join(home.dir, version, 'latest');
			if (realpathSync(dir) !== dir || !lstatSync(dir).isDirectory()) throw new Error('게시 폴더를 확인할 수 없다');
		}
	}
	return keep;
}

/** 복원과 새 작업 진입 때에만 중단된 작업을 찾는다. */
async function openShelf(input: BakeStoreInput): Promise<Shelf> {
	const home = await shelf(input);
	await recoverBakeWork(home, () => reserved(home));
	return home;
}

/** 게시가 잇달아 앞 판을 치워도 요청 하나가 오래 매달리지 않게 한다. */
const READ_TURNS = 5;

/** 그 입력으로 구워 게시한 판의 HTML과 완료 기록. 한도보다 크면 본문을 읽지 않고 크기만 준다. */
export type PublishedHtml = { record: BakeCompletionJson; size: number; html: Buffer | null };

/**
 * 폴더를 만들거나 앞 판을 걷거나 게시 잠금을 잡지 않고 읽기만 한다. 링크를 한 번 읽어 고정한 폴더에서 기록과 파일을 함께 꺼내므로 다른 판의
 * 것이 섞이지 않는다. 그사이 새 판이 게시되어 폴더가 사라졌으면 처음부터 다시 읽는다. 그 입력의 온전한 판이 없으면 null이다.
 */
export async function readPublishedHtml(
	{ dataDir, hubRoot, contentRoot, id, inputHash }: Pick<BakeStoreInput, 'dataDir' | 'hubRoot' | 'contentRoot' | 'id' | 'inputHash'>, limit: number
): Promise<PublishedHtml | null> {
	const home = { dir: shelfDir(dataDir, id), prefix: prefixOf(hubRoot, contentRoot, id) };
	const read = async (name: string): Promise<PublishedHtml | null> => {
		const record = await readRecord(home, name);
		if (!record || record.id !== id || record.inputHash !== inputHash || record.htmlHash === null) return null;
		const path = join(home.dir, name, 'latest', 'deck.html');
		const file = await lstat(path);
		if (!file.isFile()) return null;
		if (file.size > limit) return { record, size: file.size, html: null };
		const html = await readFile(path);
		return digest(html) === record.htmlHash ? { record, size: html.length, html } : null;
	};
	for (let turn = 0; turn < READ_TURNS; turn++) {
		const name = current(home);
		if (!name) return null;
		const found = await read(name).catch((error: unknown) => {
			if (missing(error)) return null;
			throw error;
		});
		if (found || current(home) === name) return found;
	}
	return null;
}

/** ZIP에는 작성 시각도 들어간다. 같은 입력을 다시 구워서 이전 판정을 옮기지 않고, 확인한 바이트 그대로 대조한다. */
async function stageCopy(
	from: string, staging: string, output: Pick<BakeResultJson, 'htmlHash' | 'zipHash'>, signal: AbortSignal
): Promise<void> {
	for (const file of pair) {
		const expected = file === 'deck.html' ? output.htmlHash : output.zipHash;
		if (expected === null) continue;
		signal.throwIfAborted();
		if (await realpath(staging) !== staging) throw new Error('굽기 폴더가 바뀌었다');
		const path = join(staging, file);
		const handle = await open(path, 'wx', 0o600);
		try {
			const finish = beginBakeWriter(path, handle.fd);
			let contentHash: string | undefined;
			try {
				await handle.writeFile(createReadStream(join(from, file), { signal }), { signal });
				contentHash = expected;
			} finally {
				finish?.(contentHash);
			}
		} finally {
			await handle.close();
		}
	}
}

/** 통과본 링크는 실제 게시자의 판정과 대조한다. 복원할 판정은 해당 검증기에서만 찾는다. */
export async function readBakeOutput(input: BakeStoreInput) {
	const home = await openShelf(input);
	try {
		const stamp = publicationStamp(input, input.id);
		const unchanged = () => publicationStamp(input, input.id) === stamp;
		const name = current(home);
		if (!name || !stamp || shelfDir(input.dataDir, input.id) !== home.dir || !await checkAliases(home, false)) return null;
		const record = await readRecord(home, name);
		if (!record || !sameInput(input, record)) return null;
		if (passed(record) !== (await passedName(home, name) === name)) return null;
		const dir = join(home.dir, name, 'latest');
		if (!await intact(dir, record) || !unchanged()) return null;
		const key = versionKey(input.version);
		const all = comparisons(record);
		const comparison = all.find((c) => versionKey(c.version) === key);
		const others = all.filter((c) => versionKey(c.version) !== key);
		const { htmlHash, zipHash } = record;
		const output = { htmlHash, zipHash, ...(others.length ? { otherComparisons: others } : {}) };
		/** 복사 도중 다른 허브가 게시해 앞 판을 치웠으면 새 판에서 다시 시작한다. */
		const stage = async (staging: string, signal: AbortSignal) => {
			if (!unchanged()) return null;
			try {
				await stageCopy(dir, staging, output, signal);
			} catch (error) {
				if (!unchanged()) return null;
				throw error;
			}
			return await intact(staging, output) && unchanged() ? output : null;
		};
		return {
			restored: comparison ? { ...record, ...output, verdict: { ...record.verdict, comparison } } : null,
			// 다른 검증기의 판정이 없는 단독 작업은 일시 실패 때 처음부터 다시 굽는다.
			stageShared: others.length ? stage : undefined
		};
	} catch (error) {
		if (missing(error)) return null;
		throw error;
	}
}

export async function restoreBake(input: BakeStoreInput): Promise<BakeCompletionJson | null> {
	return (await readBakeOutput(input))?.restored ?? null;
}

// 지금 만든 작업 폴더나, 덱과 완료 기록·바이트까지 확인한 이전 판만 걷는다.
// 사용자가 더한 파일이나 폴더, 중단된 다른 프로세스의 작업 폴더는 재귀 삭제하지 않는다.
async function discard(root: string, inode: number): Promise<void> {
	const dir = join(root, 'latest');
	if (await realpath(dir) !== dir || (await lstat(dir)).ino !== inode) return;
	if ((await readdir(root)).some((name) => !aliases.includes(name))) return;
	const entries = await readdir(dir);
	if (entries.some((name) => !files.includes(name))) return;
	const linkPath = join(root, 'last-passed');
	const retained = await entry(linkPath);
	if (retained && (!retained.isSymbolicLink() || retained.nlink !== 1)) return;
	for (const name of entries) {
		const file = await lstat(join(dir, name));
		if (!file.isFile() || file.nlink !== 1) return;
	}
	for (const name of entries) await unlink(join(dir, name));
	await rmdir(dir);
	if (retained) await unlink(linkPath);
	await rmdir(root);
}

async function retire(home: Shelf, id: string, name: string): Promise<void> {
	const root = join(home.dir, name);
	const inode = (await lstat(join(root, 'latest'))).ino;
	const record = await readRecord(home, name);
	if (!record || record.id !== id || !await intact(join(root, 'latest'), record)) return;
	if (passed(record) !== (await passedName(home, name) === name)) return;
	const latest = current(home);
	if (!latest || latest === name || await passedName(home, latest) === name) return;
	await discard(root, inode);
}

/** 덱별 한 작업을 실행한다. run 은 자식과 비교기가 파일을 놓은 뒤 반환한다. 입력이 바뀌거나 취소되면 null 이다. */
export async function withBakeStaging(
	input: BakeStoreInput,
	run: (stagingDir: string) => Promise<BakeResultJson | null>,
	isCurrent: () => boolean | Promise<boolean>,
	unchanged: () => boolean = () => true
): Promise<BakeCompletionJson | null> {
	if (!await isCurrent()) return null;
	const home = await openShelf(input);
	if (!publicationAvailable(home.dir)) {
		input.onBusy?.();
		return null;
	}
	const previous = current(home);
	const nonce = randomUUID();
	const job = process.pid + '-' + nonce;
	let root = join(home.dir, '.staging-' + job);
	await mkdir(root, { mode: 0o700 });
	const staging = join(root, 'latest');
	const pointer = join(home.dir, '.next-' + job);
	let work: ReturnType<typeof beginBakeWork> | undefined;
	let ownsPending: (() => boolean) | undefined;
	let published = false;
	let inode: number | undefined;
	try {
		await mkdir(staging);
		inode = (await lstat(staging)).ino;
		work = beginBakeWork(home, job, root);
		const result = await run(staging);
		if (!result || !await isCurrent() || shelfDir(input.dataDir, input.id) !== home.dir) return null;
		if (await realpath(staging) !== staging || (await lstat(staging)).ino !== inode || (await shelf(input, false)).dir !== home.dir) {
			throw new Error('굽기 폴더가 바뀌었다');
		}
		const record = parseBakeCompletion({
			...result, schema: result.htmlHash === null ? 2 : 1, id: input.id, inputHash: input.inputHash, segmentIds: input.segmentIds
		});
		if (!record || !sameInput(input, record) || versionKey(record.verdict.comparison.version) !== versionKey(input.version)) {
			throw new Error('굽기 완료 기록이 입력과 맞지 않는다');
		}
		const checked = pair.map((file) => fileStamp(join(staging, file)));
		if (!await intact(staging, record)) throw new Error('구운 파일이 해시와 맞지 않는다');
		finishBakeWriters(staging);
		if ((await readdir(staging)).length !== (record.htmlHash === null ? 1 : 2)) throw new Error('모르는 굽기 파일이 있다');
		const text = JSON.stringify(record);
		await writeFile(join(staging, 'completion.json'), text, { flag: 'wx', mode: 0o600 });
		checked.push(fileStamp(join(staging, 'completion.json')));
		const name = home.prefix + nonce + '-' + digest(text);
		const ready = join(home.dir, name);
		await rename(root, ready);
		root = ready;
		await symlink(name, pointer, 'dir');
		const stamp = fileStamp(pointer);
		const dir = join(root, 'latest');
		const lastLink = join(root, 'last-passed');
		let lastStamp = '';
		const sameOutput = () => realpathSync(dir) === dir && lstatSync(dir).ino === inode &&
			fileStamp(pointer) === stamp && readlinkSync(pointer) === name && fileStamp(lastLink) === lastStamp &&
			files.every((file, i) => fileStamp(join(dir, file)) === checked[i]);
		ownsPending = sameOutput;
		if (!sameOutput()) return null;
		work.record(root);
		if (!await isCurrent()) return null;
		// 비용이 큰 굽기와 입력 대조는 잠금 밖에서 한다. 잠금 안에서 앞 판을 다시 읽고 정리까지 마친다.
		return await withPublicationLock(home.dir, async (ownsLock) => {
			if (current(home) !== previous) return null;
			const last = previous && await passedName(home, previous);
			const retained = passed(record) ? name : last;
			if (!sameOutput()) return null;
			if (retained) {
				symlinkSync(retained === name ? 'latest' : join('..', retained, 'latest'), lastLink, 'dir');
				lastStamp = fileStamp(lastLink);
				work?.record(root);
			}
			await checkAliases(home, true);
			// 마지막 판 확인과 교체 사이에 감시 콜백이 끼어들지 않게 한다.
			if (!sameOutput() || current(home) !== previous || !unchanged() || shelfDir(input.dataDir, input.id) !== home.dir) return null;
			if (!ownsLock()) {
				input.onBusy?.();
				return null;
			}
			renameSync(pointer, join(home.dir, '.current'));
			published = true;
			input.onPublish?.();
			// 교체 뒤 정리 실패가 이미 게시한 판정을 뒤집지 않는다.
			for (const old of new Set([previous, last])) {
				if (old && old !== retained) await retire(home, input.id, old).catch(() => {});
			}
			return record;
		}, input.onBusy);
	} finally {
		if (published) work?.clear();
		else if (inode !== undefined) {
			try {
				const dir = join(root, 'latest');
				const sameDir = realpathSync(dir) === dir && lstatSync(dir).ino === inode;
				if (sameDir && (ownsPending || (await readdir(dir)).some((name) => name.endsWith('.writer')))) {
					if (!ownsPending || ownsPending()) await work?.discard(() => reserved(home));
				} else if (sameDir) {
					await discard(root, inode);
					if (!await entry(root)) work?.clear();
				}
			} catch {
				// 바뀌었거나 정리할 수 없는 작업을 남겨도 굽기 결과는 같다.
			}
		}
	}
}
