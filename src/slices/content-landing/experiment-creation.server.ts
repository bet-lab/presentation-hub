/** 실험을 만들기 전에 남기는 기록. 강제 종료된 뒤 허브가 만들다 만 것과 사용자가 쓴 것을 가른다. */
import { randomBytes } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, renameSync, rmdirSync, unlinkSync } from 'node:fs';
import { devNull } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import * as v from 'valibot';
import { gitText } from '../../platform/git.server.ts';
import { previousDevice, rememberLocation, restoredStamp, sameLocation } from './record-location.server.ts';
import { bindCheckout, readHead, type Checkout } from './checkout.server.ts';
import { blobName, difference, readIndex, treeOf, type Tree } from './objects.server.ts';
import { publishFile, regularFile } from './worktree.server.ts';
import { ObjectName } from './write.values.ts';

/** folder는 허브가 직접 만든 빈 폴더의 식별값이다. 없으면 워크트리와 브랜치를 아직 만들지 않았다. */
const schema = v.strictObject({
	version: v.literal(1), source: v.string(), name: v.string(), commit: v.string(),
	kind: v.optional(v.picklist(['shared', 'conflict'])), folder: v.optional(v.string())
});
export type Creation = Pick<v.InferOutput<typeof schema>, 'commit' | 'kind' | 'folder'>;

/** Git 등록 폴더와 작업 사본 상위 폴더에 심볼릭 링크나 다른 리포가 들어오면 쓰지 않는다. */
export function managedFolder(path: string, create = false): boolean {
	if (!lstatSync(path, { throwIfNoEntry: false })) {
		if (!create) return false;
		mkdirSync(path, { mode: 0o700 });
	}
	if (!lstatSync(path).isDirectory() || realpathSync.native(path) !== path ||
		lstatSync(join(path, '.git'), { throwIfNoEntry: false })) throw new Error('관리 폴더 연결이 바뀌었습니다.');
	return true;
}

const home = (live: Checkout) => join(live.commonDir, 'presentation-hub-creating');
/** 화면과 로그에도 실리는 안내라 기기 경로 대신 내용 폴더 옆의 위치로 적는다. */
export const folderName = (root: string) => join(basename(dirname(root)), basename(root));

export function folderIdentity(root: string): string | null {
	const stat = lstatSync(root, { bigint: true, throwIfNoEntry: false });
	return stat?.isDirectory() ? [stat.dev, stat.ino, stat.birthtimeNs].join(':') : null;
}

export function creationNames(live: Checkout): string[] {
	return managedFolder(home(live)) ? readdirSync(home(live)) : [];
}

/** 다른 자리에서 복사한 기록은 이 저장소의 폴더와 브랜치를 걷을 근거가 되지 않는다. */
export function readCreation(live: Checkout, name: string): Creation | null {
	const file = managedFolder(home(live)) && regularFile(join(home(live), name));
	if (!file) return null;
	try {
		const found = v.parse(schema, JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(file.bytes)));
		if (!sameLocation(live, found.source) || found.name !== name || !ObjectName.parse(found.commit, live.format)) return null;
		if (found.folder) found.folder = restoredStamp(found.folder, previousDevice(live.identity, found.source));
		return found;
	} catch {
		return null;
	}
}

export function recordCreation(live: Checkout, name: string, { commit, kind, folder }: Creation): void {
	rememberLocation(live);
	managedFolder(home(live), true);
	const text = JSON.stringify({ version: 1, source: live.identity, name, commit, kind, folder });
	publishFile(live, join(home(live), name), Buffer.from(text), 0o600, () => true);
}

export function clearCreation(live: Checkout, name: string): void {
	if (regularFile(join(home(live), name))) unlinkSync(join(home(live), name));
}

/** 커밋에서 꺼낸 그대로인 파일만 모은다. 무시 규칙과 상관없이 하나라도 다르면 그 경로를 돌려준다. */
function untouched(live: Checkout, root: string, tree: Tree): { files: string[]; folders: string[] } | string {
	const names = new Map([...tree].map(([path, entry]) => [path.normalize('NFC'), entry]));
	const files: string[] = [];
	const folders: string[] = [];
	const visit = (folder: string): string | null => {
		for (const entry of readdirSync(join(root, folder), { withFileTypes: true })) {
			const path = join(folder, entry.name);
			if (path === '.git') continue;
			if (entry.isDirectory()) {
				folders.push(path);
				const foreign = visit(path);
				if (foreign !== null) return foreign;
				continue;
			}
			const expected = names.get(path.normalize('NFC'));
			const file = entry.isFile() && expected ? regularFile(join(root, path)) : null;
			if (!file || file.mode !== expected?.mode || blobName(live, file.bytes) !== expected.oid) return path;
			files.push(path);
		}
		return null;
	};
	return visit('') ?? { files, folders };
}

/** 체크아웃을 마치면 인덱스가 생긴다. 그 뒤에 사라진 파일이나 달라진 인덱스와 브랜치는 사용자가 바꾼 것이다. */
async function changedIn(live: Checkout, name: string, root: string, commit: ObjectName, tree: Tree, index: string | null) {
	const found = untouched(live, root, tree);
	if (typeof found === 'string') return JSON.stringify(found);
	if (!index || !lstatSync(index, { throwIfNoEntry: false })) return null;
	const site = await bindCheckout({ root, branch: name, commonDir: live.commonDir }).catch(() => null);
	const staged = site && (await readHead(site)).text === commit.text ? await readIndex(site) : null;
	if (!staged) return '브랜치나 커밋';
	const kept = new Set(found.files.map((path) => path.normalize('NFC')));
	const path = difference(staged, tree)[0] ?? [...tree.keys()].find((name) => !kept.has(name.normalize('NFC')));
	return path === undefined ? null : JSON.stringify(path);
}

/** 폴더를 옮겨도 인덱스는 Git 공용 디렉터리의 등록에 남는다. 등록이 가리키는 원래 자리로 찾는다. */
function adminOf(live: Checkout, root: string): string | null {
	const parent = join(live.commonDir, 'worktrees');
	if (!managedFolder(parent)) return null;
	for (const name of readdirSync(parent)) {
		const pointer = regularFile(join(parent, name, 'gitdir'));
		const target = pointer && Buffer.from(pointer.bytes).toString('utf8').trimEnd();
		if (target && resolve(parent, name, target) === join(root, '.git')) return join(parent, name);
	}
	return null;
}

/** 등록을 걷으면 작업 폴더에는 없는 스테이징한 내용과 이름 없는 커밋이 함께 사라진다. 안내는 폴더가 있는 자리를 받아 만든다. */
async function heldByAdmin(live: Checkout, name: string, admin: string, commit: ObjectName): Promise<((root: string) => string) | null> {
	const git = (...args: string[]) => gitText(live.root, ['--git-dir=' + admin, ...args]);
	const place = (root: string) => `폴더 ${folderName(root)}(옮겼으면 옮긴 폴더)`;
	if (existsSync(join(admin, 'index'))) {
		const [staged] = (await git('diff-index', '--cached', '--name-only', '-z', 'HEAD', '--')).split('\0');
		if (staged) return (root) => `${place(root)}에 스테이징한 변경(${JSON.stringify(staged)})이 있어 그대로 두었습니다. ` +
			// 파일로 내보내면 같은 이름의 파일을 덮을 수 있다. 브랜치는 이름이 겹치면 Git이 거절하고 인덱스도 그대로 남는다.
			`그 폴더에서 git branch ${name}-staged-${randomBytes(4).toString('hex')} ` +
			'"$(git commit-tree -p HEAD -m staged "$(git write-tree)")" && git reset을 실행해 새 브랜치에 저장한 뒤';
	}
	// Git은 워크트리를 만드는 동안 HEAD에 빈 객체 이름을 적어 둔다. 그때 끊긴 등록에는 잃을 커밋이 없다.
	const pointer = regularFile(join(admin, 'HEAD'));
	if (!pointer || /^0+\s*$/.test(Buffer.from(pointer.bytes).toString('utf8'))) return null;
	const head = await git('rev-parse', 'HEAD');
	if (head !== commit.text && !await git('for-each-ref', '--count=1', '--contains', head)) {
		return (root) => `${place(root)}에 어느 브랜치에도 없는 커밋이 있어 그대로 두었습니다. 그 폴더에서 git branch <새 이름>으로 이름을 붙인 뒤`;
	}
	return null;
}

/**
 * 만들다 만 폴더·등록·브랜치를 걷는다. 사용자가 쓴 것이 있으면 아무것도 지우지 않고 무엇을 옮길지 돌려준다.
 * 확인한 뒤 지우기까지 편집기가 같은 경로에 저장할 수 있으므로, 폴더를 옆으로 옮겨 자리를 비우고 다시 확인한 뒤에만 지운다.
 */
export async function discardCreation(
	live: Checkout, name: string, root: string, made: Creation, rows: readonly { path: string; branch?: string }[]
): Promise<string | null> {
	const commit = ObjectName.parse(made.commit, live.format);
	if (!commit) throw new Error('만들던 커밋을 확인할 수 없습니다.');
	const foreign = (what: string, folder = root) =>
		`폴더 ${folderName(folder)}에 허브가 만들지 않은 변경(${what})이 있어 그대로 두었습니다. 폴더를 다른 곳으로 옮긴 뒤`;
	const own = () => made.folder ? folderIdentity(root) === made.folder : !!folderIdentity(root) && !readdirSync(root).length;
	const ref = 'refs/heads/' + name;
	const tip = await gitText(live.root, ['for-each-ref', '--format=%(objectname)', ref]);
	const tree = await treeOf(live, commit);
	let admin = adminOf(live, root);
	const present = !!lstatSync(root, { throwIfNoEntry: false });
	const identity = folderIdentity(root);
	if (present) {
		if (!own()) return `폴더 ${folderName(root)}는 허브가 만들던 것이 아니어서 그대로 두었습니다. 폴더를 다른 곳으로 옮긴 뒤`;
		const pointer = regularFile(join(root, '.git'));
		if (pointer) {
			admin = Buffer.from(pointer.bytes).toString('utf8').replace(/^gitdir: /, '').trimEnd();
			if (dirname(admin) !== join(live.commonDir, 'worktrees')) return foreign('".git"');
		}
	}
	const held = () => admin && heldByAdmin(live, name, admin, commit);
	const kept = await held();
	if (kept) return kept(root);
	const index = admin && join(admin, 'index');
	if (present) {
		const changed = await changedIn(live, name, root, commit, tree, index);
		if (changed !== null) return foreign(changed);
	}
	if (tip && (!made.folder || tip !== commit.text || rows.some((row) => row.branch === name && row.path !== root))) {
		return `브랜치 ${name}에 허브가 만들지 않은 커밋이나 작업 사본이 있어 그대로 두었습니다. ` +
			`내용 폴더에서 git branch -m ${name} <새 이름>으로 이름을 바꾼 뒤`;
	}
	if (present) {
		const aside = root + '-unfinished-' + randomBytes(4).toString('hex');
		renameSync(root, aside);
		const late = await held();
		const found = untouched(live, aside, tree);
		if (late || typeof found === 'string' || folderIdentity(aside) !== identity) {
			const vacant = !lstatSync(root, { throwIfNoEntry: false });
			if (vacant) renameSync(aside, root);
			const at = vacant ? root : aside;
			return late ? late(at) : foreign(typeof found === 'string' ? JSON.stringify(found) : '폴더 교체', at);
		}
		for (const path of found.files) unlinkSync(join(aside, path));
		for (const path of found.folders.reverse()) rmdirSync(join(aside, path));
		if (lstatSync(join(aside, '.git'), { throwIfNoEntry: false })) unlinkSync(join(aside, '.git'));
		rmdirSync(aside);
	}
	if (rows.some((row) => row.path === root)) {
		await gitText(live.root, ['-c', 'core.hooksPath=' + devNull, 'worktree', 'remove', '--force', '--force', root]);
	}
	if (tip) await gitText(live.root, ['update-ref', '-d', ref, commit.text]);
	return null;
}
