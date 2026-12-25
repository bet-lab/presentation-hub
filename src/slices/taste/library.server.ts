/** 한 판의 바이트로만 항목·묶음·진술을 잇는다. 저장과 ETag 대조는 호출자의 몫이다. */
import { constants } from 'node:fs';
import { lstat, open, readdir, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import type { ChangeItem, DecodeLibraryJson, LibraryEdit, LibraryFile, LibraryResult } from './ports.ts';
import { ItemId, type PieceListJson } from './set.values.ts';
import { createRefSet, editRefSet, readRefSet, type RefSetJson } from './set.wire.ts';
import { editTasteStatement, readTasteStatement, type TasteStatementJson } from './statement.wire.ts';
import type { TasteIssueJson } from './taste.values.ts';

const byPath = (a: LibraryFile, b: LibraryFile) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
const itemFile = (file: LibraryFile) => file.path.startsWith('library/items/') || file.path === 'library/reasons.json';

/** 항목과 까닭 목록만 항목 검사에 넘긴다. 읽기 실패는 목록 조립에서 그대로 돌려준다. */
export function referenceFiles(source: LibraryResult<readonly LibraryFile[]>): LibraryFile[] {
	return source.ok ? source.value.filter(itemFile).sort(byPath) : [];
}

/** JSON 외의 파일 오류에도 상대 경로만 적는다. */
function issue(file: string, rule: string, message: string): TasteIssueJson {
	return { file, path: '', rule, message };
}

/** 조각 목록과 판정은 그대로 두고 묶음과 진술만 더한다. */
type Groups = { sets: RefSetJson[]; statements: TasteStatementJson[] };

/** 순서와 무관하게 항목, 묶음, 범위 순으로 검사한다. 중복 id는 경로 일치와 중복 경로 검사로 거절한다. */
export function collectLibrary<Catalog extends { targets: readonly PieceListJson[] }>(
	source: LibraryResult<readonly LibraryFile[]>, references: LibraryResult<Catalog>, decode: DecodeLibraryJson
): LibraryResult<Catalog & Groups> {
	if (!source.ok) return source;
	const files = source.value;
	const issues: TasteIssueJson[] = [];
	const paths = new Set<string>();
	const groups: LibraryFile[] = [];
	const sentences: LibraryFile[] = [];
	for (const file of [...files].sort(byPath)) {
		const { path } = file;
		if (paths.has(path)) issues.push(issue(path, 'library-duplicate', '같은 경로가 둘이다'));
		paths.add(path);
		if (/^library\/(?:sets\/|statements\/)?\.(?:DS_Store|gitkeep)$/.test(path)) continue;
		if (path.startsWith('library/sets/')) groups.push(file);
		else if (path.startsWith('library/statements/')) sentences.push(file);
		else if (!itemFile(file) && !/^library\/(?:taste\/|requests\/|hub-tokens\.json$)/.test(path)) {
			issues.push(issue(path, 'library-path', '라이브러리의 파일 경로를 확인한다'));
		}
	}
	if (!references.ok) return { ok: false, issues: [...issues, ...references.issues] };
	const { targets } = references.value;
	const items = new Set(targets.map(({ id }) => id));
	const sets: RefSetJson[] = [];
	for (const file of groups) {
		const raw = decode(file.path, file.bytes);
		const result = raw.ok ? readRefSet(file.path, raw.value, targets) : raw;
		if (result.ok) sets.push(result.value);
		else issues.push(...result.issues);
	}
	const scopes = sets.map(({ id }) => id);
	const statements: TasteStatementJson[] = [];
	for (const file of sentences) {
		const raw = decode(file.path, file.bytes);
		const result = raw.ok ? readTasteStatement(file.path, raw.value, scopes) : raw;
		if (!result.ok) {
			issues.push(...result.issues);
			continue;
		}
		// from은 발언 요지나 테마 이름일 수도 있다. 항목 id인 경우만 이 판에서 찾는다.
		const evidence = result.value.from && ItemId.parse(result.value.from);
		if (evidence && !items.has(evidence.text)) {
			issues.push({ file: file.path, path: '/from', rule: 'missing-item', message: '진술의 근거 항목이 없다' });
		}
		statements.push(result.value);
	}
	return issues.length ? { ok: false, issues } : { ok: true, value: { ...references.value, sets, statements } };
}

/** 묶음의 원문에서 들여쓰기와 줄바꿈을 따른다. 고치지 않은 줄이 커밋에 섞이지 않는다. */
function writeSet(path: string, value: RefSetJson, source = '{\n\t"'): LibraryFile {
	const indent = /^\s*\{\r?\n([ \t]+)"/.exec(source)?.[1] ?? '\t';
	const newline = source.includes('\r\n') ? '\r\n' : '\n';
	return { path, bytes: new TextEncoder().encode((JSON.stringify(value, null, indent) + '\n').replaceAll('\n', newline)) };
}

/** 묶음만 없는 경로를 새로 만들 수 있다. 이미 있는지는 저장하는 쪽이 조건부 요청으로 정한다. */
function editSet(
	files: readonly LibraryFile[], path: string, patch: Uint8Array, targets: readonly PieceListJson[], decode: DecodeLibraryJson
): LibraryResult<LibraryFile> {
	const raw = decode(path, patch);
	if (!raw.ok) return raw;
	const source = files.find((file) => file.path === path);
	if (!source) {
		const made = createRefSet(path, raw.value, targets, new Date().toISOString());
		return made.ok ? { ok: true, value: writeSet(path, made.value) } : made;
	}
	const text = new TextDecoder().decode(source.bytes);
	// 앞에서 이 판의 묶음을 모두 검사했으므로 원문을 그대로 묶음으로 읽는다.
	const current: RefSetJson = JSON.parse(text);
	const edited = editRefSet(path, current, raw.value, targets);
	return edited.ok ? { ok: true, value: writeSet(path, edited.value, text) } : edited;
}

/** 기존 파일에만 적용한다. 묶음은 새로 만들 수도 있다. 항목 편집은 이유 목록에 낱말을 더할 수 있고, 그 밖에는 다른 파일의 내용이나 소속을 바꾸지 않는다. */
export function editLibraryFile(
	files: readonly LibraryFile[], path: string, patch: Uint8Array,
	result: LibraryResult<Groups & { targets: readonly PieceListJson[] }>, changeItem: ChangeItem, decode: DecodeLibraryJson
): LibraryResult<LibraryEdit> {
	if (!result.ok) return result;
	const item = result.value.targets.find(({ id }) => path === `library/items/${id}.json`);
	if (item) return changeItem(files.filter(itemFile), item.id, patch);
	if (path.startsWith('library/sets/')) return editSet(files, path, patch, result.value.targets, decode);
	const statement = result.value.statements.find(({ id }) => path === `library/statements/${id}.json`);
	if (!statement) return { ok: false, issues: [issue(path, 'library-target', '바꿀 항목이나 묶음, 진술이 없다')] };
	const sets = result.value.sets.map(({ id }) => id);
	const raw = decode(path, patch);
	if (!raw.ok) return raw;
	const edited = editTasteStatement(path, statement, raw.value, sets);
	if (!edited.ok) return edited;
	if (edited.value.text === statement.text && edited.value.state === statement.state) {
		const source = files.find((file) => file.path === path);
		if (source) return { ok: true, value: source };
	}
	const bytes = new TextEncoder().encode(JSON.stringify(edited.value, null, '\t') + '\n');
	return { ok: true, value: { path, bytes } };
}

/** 링크나 다른 파일로 바뀌었거나 읽는 동안 내용이 달라졌다면 원문·ETag 어느 쪽으로도 쓰지 않는다. */
async function readRegular(file: string): Promise<Uint8Array> {
	const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	try {
		const before = await handle.stat({ bigint: true });
		const current = await lstat(file, { bigint: true });
		if (!before.isFile() || before.nlink !== 1n || current.dev !== before.dev || current.ino !== before.ino ||
			await realpath(file) !== file) throw new Error('라이브러리 파일 경로가 달라졌다');
		const bytes = await handle.readFile();
		if (BigInt(bytes.length) !== before.size || (await handle.stat({ bigint: true })).ctimeNs !== before.ctimeNs) {
			throw new Error('읽는 동안 라이브러리 파일이 바뀌었다');
		}
		return bytes;
	} finally {
		await handle.close();
	}
}

/** .hub/check의 작업 폴더 또는 반영할 커밋을 푼 사본에서만 읽는다. 링크와 특수 파일은 따라가지 않는다. */
export async function readLibraryFolder(contentRoot: string): Promise<LibraryResult<LibraryFile[]>> {
	const files: LibraryFile[] = [];
	const issues: TasteIssueJson[] = [];
	const root = await realpath(contentRoot).catch(() => null);
	if (!root) return { ok: false, issues: [issue('library', 'library-read', '내용 폴더를 읽지 못했다')] };
	/** 캔버스에는 이름 폴더 한 단계만 더 둔다. 요청 폴더와 흡수하기 전의 자료를 둔 폴더의 내용은 읽지 않는다. */
	async function visit(folder: string, path: string): Promise<void> {
		const file = join(folder, path);
		try {
			const stat = await lstat(file);
			// 이미 허용한 폴더에서 Finder가 만든 파일과 빈 폴더를 커밋하려고 둔 파일만 건너뛴다. 링크는 같은 이름이어도 거절한다.
			if (stat.isFile() && stat.nlink === 1 && /\/\.(?:DS_Store|gitkeep)$/.test(path)) return;
			const directory = /^library(?:\/(?:items|sets|statements|taste(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)?))?$/;
			if (stat.isDirectory() && directory.test(path)) {
				for (const entry of await readdir(file, { withFileTypes: true })) {
					if (path === 'library' && entry.isDirectory() && (entry.name === 'requests' || entry.name === 'inbox')) continue;
					await visit(folder, path + '/' + entry.name);
				}
			} else if (stat.isFile()) files.push({ path, bytes: await readRegular(file) });
			else issues.push(issue(path, 'library-path', '라이브러리에는 일반 파일을 둔다'));
		} catch (error) {
			if (path === 'library' && error instanceof Error && 'code' in error && error.code === 'ENOENT') return;
			issues.push(issue(path, 'library-read', '라이브러리 파일을 읽지 못했다'));
		}
	}
	await visit(root, 'library');
	return issues.length ? { ok: false, issues } : { ok: true, value: files };
}
