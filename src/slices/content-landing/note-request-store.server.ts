/** 기기 데이터 폴더의 비공개 기록. 콘텐츠의 파일·커밋·알림 경로를 사용하지 않는다. */
import { createHash, randomUUID } from 'node:crypto';
import { closeSync, lstatSync, mkdirSync, openSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import * as v from 'valibot';
import { NoteIdSchema, NoteRequestSchema } from './command-note.wire.ts';
import { regularFile } from './worktree.server.ts';
import { decode } from './write-request.server.ts';
import { uniqueLibraryFields } from './write-request.wire.ts';
import type { WriterCheckout } from './writer-guard.server.ts';

const MAX_ROWS = 128;
const MAX_BYTES = 8 * 1024 * 1024;
const RETIRED_IDS = 1024;
const KEEP_MS = 30 * 86_400_000;
const Instant = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const Owner = v.pipe(v.string(), v.regex(/^(?:local|[a-f0-9]{64})$/));
const Signature = v.pipe(v.string(), v.regex(/^[a-f0-9]{64}$/));
const Row = v.pipe(v.strictObject({
	owner: Owner, segmentId: v.string(), item: NoteRequestSchema, updated: Instant,
	anchor: v.optional(v.strictObject({
		progress: v.pipe(v.number(), v.minValue(0), v.maxValue(1)), screen: Signature
	})),
	receipt: v.optional(v.strictObject({ target: Signature, accepted: v.optional(Signature) })),
	until: v.optional(Instant), saved: v.optional(v.pipe(v.string(), v.regex(/^"[a-f0-9]{64}"$/)))
}), v.check(({ item, until, saved, receipt, anchor }) =>
	item.missing === undefined && item.segmentId === undefined && item.progress === undefined &&
	(receipt !== undefined) === (!!anchor && item.state === 'applied') &&
	!(item.state === 'applied' && item.proposal?.outcome) &&
	(item.state === 'deleted') === (until !== undefined) &&
	(item.state === 'applied') === (saved !== undefined) && (item.state === 'applied') === (item.applied !== undefined) &&
	(item.state === 'reply' || item.state === 'applied') === (item.proposal !== undefined)));
const Archive = v.pipe(v.strictObject({
	v: v.literal(1), rows: v.pipe(v.array(Row), v.maxLength(MAX_ROWS)), retired: v.pipe(v.array(NoteIdSchema), v.maxLength(RETIRED_IDS))
}), v.check(({ rows }) => new Set(rows.map(({ item }) => item.id)).size === rows.length));

/** owner는 기기에서만 대조하는 값이다. 공개하는 item에는 최초 표시 이름만 남는다. */
export type NoteRow = v.InferOutput<typeof Row>;
/** 읽은 파일과 같은 판에서만 한 번 게시한다. 응답을 잃은 뒤 같은 요청 번호를 다시 쓰지 않는다. */
export type NoteQueue = { rows: NoteRow[]; retired: string[]; save(id: string, dismiss?: boolean): boolean };

/** 링크·공유 권한·과대 파일을 열지 않는다. 파일을 바꾸면 새 기록으로 덮지 않는다. */
function identity(file: string, folder = false) {
	const info = lstatSync(file, { throwIfNoEntry: false, bigint: true });
	if (!info && !folder) return null;
	if (!info || Number(info.uid) !== process.getuid?.() || realpathSync.native(file) !== file ||
		(folder ? !info.isDirectory() || (info.mode & 0o7777n) !== 0o700n :
			!info.isFile() || info.nlink !== 1n || info.size > MAX_BYTES || (info.mode & 0o7777n) !== 0o600n)) {
		throw new Error('노트 요청의 저장 위치를 확인할 수 없습니다.');
	}
	return info.dev + ':' + info.ino + (folder ? '' : ':' + info.ctimeNs);
}

/** 손상된 자료나 모르는 판을 빈 목록으로 처리하지 않는다. */
function read(file: string): v.InferOutput<typeof Archive> {
	const bytes = regularFile(file)?.bytes;
	const text = bytes && decode(bytes);
	if (text && uniqueLibraryFields(text)) {
		const result = v.safeParse(Archive, JSON.parse(text));
		if (result.success) return result.output;
	}
	throw new Error('노트 요청 기록을 읽을 수 없습니다.');
}

/** 설정한 데이터 폴더가 다른 Git 작업 사본 안에 있거나 도중에 링크로 바뀌면 만들지 않는다. */
function privateDir(dataDir: string) {
	if (!isAbsolute(dataDir)) throw new Error('노트 요청의 데이터 폴더를 확인하세요.');
	for (let dir = dataDir; dirname(dir) !== dir; dir = dirname(dir)) {
		const entry = lstatSync(dir, { throwIfNoEntry: false });
		if (entry && (!entry.isDirectory() || realpathSync.native(dir) !== dir || lstatSync(join(dir, '.git'), { throwIfNoEntry: false }))) {
			throw new Error('노트 요청은 저장소 밖의 데이터 폴더에만 보관합니다.');
		}
	}
	const dir = join(dataDir, 'note-requests');
	mkdirSync(dir, { mode: 0o700, recursive: true });
	return dir;
}

/** 용량이 모자랄 때만 반영 건, 이어서 30일 지난 옛 판과 답을 정리한다. 방금 다룬 행은 남긴다. */
function compact(rows: NoteRow[], retired: string[], id: string, stale: (row: NoteRow) => boolean, now: number) {
	const protectedRow = rows.find((row) => row.item.id === id);
	if (!protectedRow) return false;
	protectedRow.updated = now;
	const sizes = rows.map((row) => Buffer.byteLength(JSON.stringify(row)) + 1);
	let size = sizes.reduce((sum, bytes) => sum + bytes, 0);
	// 반영 기록이나 삭제 기한을 더할 자리가 있어야 한도에 닿은 뒤에도 정리할 수 있다.
	const reserved = 384 * MAX_ROWS + RETIRED_IDS * 40;
	while (rows.length > MAX_ROWS || size + reserved > MAX_BYTES) {
		const parents = new Set(rows.map((row) => row.item.parent));
		const removable = (row: NoteRow) => row !== protectedRow && !parents.has(row.item.id);
		let index = rows.findIndex((row) => removable(row) && row.item.state === 'applied');
		if (index === -1) index = rows.findIndex((row) =>
			removable(row) && now - row.updated >= KEEP_MS && (row.item.state === 'reply' || stale(row)));
		if (index === -1) return false;
		size -= sizes.splice(index, 1)[0];
		retired.push(rows.splice(index, 1)[0].item.id);
	}
	return true;
}

/** 허브 쓰기 큐 안에서만 연다. 같은 이름의 실험을 다시 만들어도 이전 등록의 자료가 보이지 않는다. */
export function openNotes(dataDir: string, writer: WriterCheckout, deck: string, tag: string, now: number,
	stale = (row: NoteRow) => row.item.tag !== tag): NoteQueue {
	const info = lstatSync(writer.gitDir, { bigint: true });
	// 재시동 때 바뀔 수 있는 장치 번호는 한 번의 읽기·저장 중 위치를 대조하는 identity에서만 쓴다.
	const key = createHash('sha256').update(JSON.stringify([
		writer.root, writer.branch, writer.gitDir, String(info.ino), String(info.birthtimeNs), deck
	])).digest('hex');
	const dir = privateDir(dataDir);
	const parent = identity(dir, true);
	const file = join(dir, key + '.json');
	const before = identity(file);
	const { rows, retired }: v.InferOutput<typeof Archive> = before ? read(file) : { v: 1, rows: [], retired: [] };
	const active = rows.filter((row) => {
		if (row.until === undefined || row.until > now) return true;
		retired.push(row.item.id);
		return false;
	});
	if (identity(dir, true) !== parent || identity(file) !== before) throw new Error('노트 요청 기록이 바뀌었습니다.');

	/** 저장 중 권한이나 대상 파일이 달라지면 기존 파일을 그대로 둔다. */
	function save(id: string, dismiss = false) {
		if (dismiss) {
			const index = active.findIndex((row) => row.item.id === id && row.item.state === 'reply');
			if (index === -1 || active.some((row) => row.item.parent === id)) return false;
			retired.push(active.splice(index, 1)[0].item.id);
		} else if (!compact(active, retired, id, stale, now)) return false;
		const bytes = Buffer.from(JSON.stringify({ v: 1, rows: active, retired: retired.slice(-RETIRED_IDS) }));
		if (bytes.length > MAX_BYTES) return false;
		const temp = join(dir, randomUUID() + '.tmp');
		const fd = openSync(temp, 'wx', 0o600);
		let published = false;
		try {
			writeFileSync(fd, bytes, { flush: true });
			if (identity(dir, true) !== parent || identity(file) !== before || !identity(temp)) {
				throw new Error('노트 요청 기록이 바뀌었습니다.');
			}
			renameSync(temp, file);
			published = true;
		} finally {
			closeSync(fd);
			if (!published) unlinkSync(temp);
		}
		return true;
	}
	return { rows: active, retired, save };
}
