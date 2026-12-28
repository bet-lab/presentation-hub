import { readFile, realpath, stat } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { error } from '@sveltejs/kit';
import { runGit } from '../../platform/git-runner.server.ts';
import { branchJson, browserWorkspaceList, type BrowserWorkspaceListJson } from './browser-list.wire.ts';
import {
	Detached,
	DuplicateWorktree,
	FoundWorktree,
	GoneWorktree,
	MisnamedWorktree,
	MissingWorktree,
	OpenableWorkspace,
	type Branch,
	type ListedWorktree,
	type WorktreeEntry
} from './worktree.model.ts';
import { classifyWorktrees } from './worktrees.decide.ts';
import { BranchName, FolderName, InvalidValue, WorktreePath } from './workspace-name.values.ts';

// 내용 리포의 워크트리를 git 에게 묻는다. 등록 절차가 없어 에이전트가 직접 만든 워크트리도 나온다.
// 내용 폴더가 그 리포 워크트리의 맨 위일 때만 목록을 낸다. 하위 폴더이면(허브 리포 안의 예제 내용처럼) 다른 워크트리의
// 같은 자리가 내용 폴더라는 보장이 없으므로 빈 목록이다. git 리포가 아니어도 빈 목록이다. git 을 띄우지 못했거나 목록을 읽다
// 실패하면 목록을 읽지 못한 것(null)이다. 워크트리가 없는 것과 가르기 위해서다.

/** 작업 공간 목록. path 는 기기의 경로라 서버 안에서만 쓴다. 차례는 이름 순이다 */
export type WorkspaceListJson = { workspaces: { name: string; path: string; branch: string | null; openable: boolean }[] };

const MAX_BUFFER = 16 * 1024 * 1024;

/** 바깥에서 물려받은 GIT_DIR 같은 값이 다른 리포를 읽게 하지 않는다 */
const gitEnv = (): NodeJS.ProcessEnv =>
	Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));

const git = async (dir: string, ...args: string[]): Promise<string> => {
	try {
		return (await runGit(['-C', dir, ...args], { env: gitEnv(), maxBuffer: MAX_BUFFER })).stdout.toString('utf8');
	} catch (cause) {
		// 로그에서 읽을 수 있게 Git이 남긴 까닭을 글로 바꾼다.
		if (cause instanceof Error && 'stderr' in cause) throw Object.assign(cause, { stdout: '', stderr: String(cause.stderr) });
		throw cause;
	}
};

/** 그 경로가 없다는 오류다(ENOENT·ENOTDIR). 권한이나 자원 때문에 읽지 못한 것과는 오류 글이 아니라 코드로 가른다 */
export const isMissing = (cause: unknown): boolean =>
	cause instanceof Error && 'code' in cause && (cause.code === 'ENOENT' || cause.code === 'ENOTDIR');

/** 실제 경로. 그 경로가 없으면 null 이고, 있는지 읽지 못했으면(권한 등) 던진다 */
const realOrNull = async (path: string): Promise<string | null> => {
	try {
		return await realpath(path);
	} catch (cause) {
		if (isMissing(cause)) return null;
		throw cause;
	}
};

/**
 * git 이 돌아 0 이 아닌 코드로 끝났다(리포가 아니거나 .git 안이다). git 을 띄우지 못한 것(코드가 ENOENT 같은 글)이나 신호로
 * 끝난 것(코드가 없다)과는 오류 글을 읽지 않고 코드의 꼴로 가른다
 */
const exitedWithCode = (cause: unknown): boolean => cause instanceof Error && 'code' in cause && typeof cause.code === 'number';

/** 내용 폴더(라이브)와 그 리포의 공용 git 폴더(워크트리들이 함께 쓰는 .git). 둘 다 실제 경로다 */
type Repo = { live: string; common: string };

/**
 * 내용 폴더와 그 리포의 공용 git 폴더. 그 폴더가 없거나 git 워크트리의 맨 위가 아니면 null 이다. 읽지 못했으면 던진다: git 을 띄우지
 * 못했거나, 경로를 권한 등으로 읽지 못했거나, 맨 위의 표시(.git)가 있는데 git 이 0 이 아닌 코드로 끝났다
 */
const topLevel = async (contentRoot: string): Promise<Repo | null> => {
	const root = await realOrNull(contentRoot);
	if (root === null) return null;
	let shown: string;
	try {
		shown = await git(root, 'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir');
	} catch (cause) {
		if (!exitedWithCode(cause)) throw cause;
		// git 이 0 이 아닌 코드로 끝났다. 내용 폴더에 .git 이 없으면 리포의 맨 위가 아니다(리포가 아니거나 .git 안이다).
		// .git 이 있으면 리포인데 git 이 읽지 못한 것이다
		if ((await realOrNull(join(root, '.git'))) === null) return null;
		throw cause;
	}
	const [top = '', common = ''] = shown.split('\n');
	if ((await realOrNull(top)) !== root) return null;
	return { live: root, common: await realpath(common) };
};

/** git 워크트리의 맨 위인 폴더. commonDir 는 그 리포의 공용 git 폴더의 실제 경로, branch 는 체크아웃한 브랜치(분리된 HEAD 면 null)다 */
export type CheckoutJson = { commonDir: string; branch: string | null };

const HEADS = 'refs/heads/';

/**
 * 체크아웃한 브랜치의 이름. 분리된 HEAD 면 null 이다. 커밋이 아직 없는 브랜치도 이름을 준다. 줄인 이름(--short)을 읽지 않는다:
 * 같은 이름의 태그가 있으면 git 이 줄인 이름을 heads/<이름> 으로 늘려 적어, 브랜치 이름과 달라진다
 */
const currentBranch = async (root: string): Promise<string | null> => {
	try {
		// 이름에는 유니코드 공백이 들 수 있어 git 이 붙인 줄바꿈만 뗀다
		const ref = (await git(root, 'symbolic-ref', '--quiet', 'HEAD')).replace(/\n$/, '');
		return ref.startsWith(HEADS) ? ref.slice(HEADS.length) : null;
	} catch (cause) {
		// --quiet 는 HEAD 가 브랜치를 가리키지 않으면 글 없이 1 로 끝난다. 그 밖의 실패는 읽지 못한 것이다
		if (cause instanceof Error && 'code' in cause && cause.code === 1) return null;
		throw cause;
	}
};

/**
 * 위치와 브랜치를 git 한 번으로 읽는다. 저장이 쓰기 직전마다 세 폴더의 체크아웃을 읽으므로 프로세스 수가 저장 시간이 된다.
 * 커밋이 없는 브랜치, 리포의 맨 위가 아닌 폴더처럼 이 꼴로 답을 다 얻지 못하면 null 이다. 그때는 나눠 읽어 까닭을 가른다
 */
const readAtOnce = async (folder: string): Promise<CheckoutJson | null> => {
	const root = await realOrNull(folder);
	if (root === null) return null;
	let shown: string;
	try {
		shown = await git(root, 'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir', '--symbolic-full-name', 'HEAD');
	} catch (cause) {
		if (exitedWithCode(cause)) return null;
		throw cause;
	}
	const [top, common, ref, end, ...extra] = shown.split('\n');
	// 줄바꿈이 든 경로, HEAD 라는 이름의 브랜치가 따로 있는 리포는 줄 수가 다르다
	if (top !== root || !common || !ref || end !== '' || extra.length > 0) return null;
	return { commonDir: await realpath(common), branch: ref.startsWith(HEADS) ? ref.slice(HEADS.length) : null };
};

/**
 * 폴더가 git 워크트리의 맨 위이면 그 체크아웃(공용 git 폴더와 브랜치), 아니면(하위 폴더, 리포가 아님, 없는 폴더) null 이다.
 * 기기의 매체 폴더가 공용 git 폴더 아래에 있어, 배선이 매체를 읽고 들이는 쪽(media)에 넘긴다. 읽지 못했으면(git 을 띄우지
 * 못했다 등) 던진다
 */
export async function readCheckout(folder: string): Promise<CheckoutJson | null> {
	const found = await readAtOnce(folder);
	if (found) return found;
	const repo = await topLevel(folder);
	return repo === null ? null : { commonDir: repo.common, branch: await currentBranch(repo.live) };
}

/** 파일의 글. 그 파일이 없으면 null 이고, 읽지 못했으면(권한 등) 던진다 */
const textOrNull = async (path: string): Promise<string | null> => {
	try {
		return await readFile(path, 'utf8');
	} catch (cause) {
		if (isMissing(cause)) return null;
		throw cause;
	}
};

/**
 * 폴더(found)가 git 이 registered 에 등록한 이 리포의 워크트리인지 본다. git 을 띄우지 않고 그 안의 .git 을 읽는다.
 * - .git 이 폴더면 주 워크트리다. 그 폴더가 리포의 공용 git 폴더이고, 등록된 경로가 그 부모여야 한다.
 * - .git 이 파일이면 덧붙인 워크트리다. 그 파일이 가리키는 관리 폴더가 공용 git 폴더의 worktrees 아래에 있고, 관리 폴더가 거꾸로
 *   가리키는 곳(gitdir)이 등록된 경로의 .git 이어야 한다. 등록된 폴더를 다른 체크아웃으로 가는 링크로 바꾸면 여기서 걸린다.
 * .git 이 없거나 꼴이 틀리면 false 다. 읽지 못했으면(권한 등) 던진다
 */
const isRegisteredHere = async (found: string, registered: string, common: string): Promise<boolean> => {
	const dotGit = join(found, '.git');
	let isFolder: boolean;
	try {
		isFolder = (await stat(dotGit)).isDirectory();
	} catch (cause) {
		if (isMissing(cause)) return false;
		throw cause;
	}
	if (isFolder) return (await realOrNull(dotGit)) === common && registered === dirname(common);
	const pointer = /^gitdir: (.+)$/m.exec((await textOrNull(dotGit)) ?? '')?.[1];
	if (pointer === undefined) return false;
	const admin = await realOrNull(resolve(found, pointer.trim()));
	if (admin === null || dirname(admin) !== join(common, 'worktrees')) return false;
	const back = await textOrNull(join(admin, 'gitdir'));
	return back !== null && resolve(admin, back.trim()) === join(registered, '.git');
};

/** `worktree list --porcelain -z` 의 덩이 하나. 줄마다 NUL 로 끝나고 덩이는 빈 줄(NUL 하나 더)로 나뉜다 */
type Block = { path: string; lines: string[] };

const blocksOf = (output: string): Block[] => {
	const blocks: Block[] = [];
	let current: Block | null = null;
	for (const line of output.split('\0')) {
		if (line === '') {
			current = null;
			continue;
		}
		if (line.startsWith('worktree ')) {
			current = { path: line.slice('worktree '.length), lines: [] };
			blocks.push(current);
			continue;
		}
		current?.lines.push(line);
	}
	return blocks;
};

const has = (block: Block, word: string): boolean => block.lines.some((line) => line === word || line.startsWith(`${word} `));

const branchOf = (block: Block): Branch => {
	const ref = block.lines.find((line) => line.startsWith('branch '))?.slice('branch '.length);
	if (ref === undefined) return new Detached();
	const name = BranchName.parse(ref.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : ref);
	return name instanceof InvalidValue ? new Detached() : name;
};

/**
 * git 이 낸 덩이 하나를 사실로 바꾼다. 작업 트리가 없는 것(bare)과 라이브 자신은 뺀다. 폴더나 그 안의 .git 을 읽지
 * 못했으면 던진다 — git 이 prunable 로 낸 것도 그렇다(git 은 폴더나 .git 을 읽지 못한 것도 prunable 로 낸다). 없는 폴더로 치면
 * 열려 있던 감시를 멈춘다. 다 읽혔는데 git 이 prunable 로 냈거나, 폴더가 등록된 이 리포의 워크트리가 아니면(.git 이 없다, 다른
 * 체크아웃으로 가는 링크로 바뀌었다) 없는 것으로 본다. 이름은 등록된 경로의 마지막 이름이고, 폴더가 있으면 경로는 실제 경로다
 */
const listedOf = async (block: Block, repo: Repo): Promise<ListedWorktree | null> => {
	if (has(block, 'bare')) return null;
	const found = await realOrNull(block.path);
	// 폴더가 있으면 그 안의 .git 을 읽어 본다. 권한 등으로 읽지 못하면 여기서 던진다
	const registered = found !== null && (await isRegisteredHere(found, block.path, repo.common));
	const real = registered && !has(block, 'prunable') ? found : null;
	if (real === repo.live) return null;
	const path = WorktreePath.parse(real ?? block.path);
	const folder = FolderName.parse(basename(block.path));
	if (path instanceof InvalidValue || folder instanceof InvalidValue) return null;
	const branch = branchOf(block);
	return real === null ? new GoneWorktree(folder, path, branch) : new FoundWorktree(folder, path, branch);
};

/**
 * 내용 리포의 워크트리를 목록의 항목으로 가른다. 라이브(내용 폴더 자신)와 작업 트리가 없는 것(bare)은 뺀다.
 * 폴더가 있는 워크트리의 경로는 실제 경로다. 차례는 이름 순이다.
 * 목록을 읽지 못했으면 로그에 적고 null 이다. 워크트리가 없는 것(빈 목록)과 다르다. 읽지 못한 것은 git 을 띄우지 못했거나, 리포인데
 * git 이 실패했거나, 내용 폴더나 워크트리 폴더가 있는지를 권한 등으로 읽지 못한 것이다
 */
export async function listWorktrees(contentRoot: string): Promise<WorktreeEntry[] | null> {
	const listed: ListedWorktree[] = [];
	try {
		const repo = await topLevel(contentRoot);
		if (repo === null) return [];
		const output = await git(repo.live, 'worktree', 'list', '--porcelain', '-z');
		for (const block of blocksOf(output)) {
			const worktree = await listedOf(block, repo);
			if (worktree !== null) listed.push(worktree);
		}
	} catch (cause) {
		console.error('내용 리포의 워크트리 목록을 읽지 못했다:', cause);
		return null;
	}
	return classifyWorktrees(listed);
}

const entryJson = (entry: WorktreeEntry): WorkspaceListJson['workspaces'][number] => {
	if (entry instanceof OpenableWorkspace) {
		return { name: entry.name.text, path: entry.path.text, branch: branchJson(entry.branch), openable: true };
	}
	if (entry instanceof DuplicateWorktree) {
		return { name: entry.name.text, path: entry.path.text, branch: branchJson(entry.branch), openable: false };
	}
	if (entry instanceof MisnamedWorktree || entry instanceof MissingWorktree) {
		return { name: entry.folder.text, path: entry.path.text, branch: branchJson(entry.branch), openable: false };
	}
	const unreachable: never = entry;
	return unreachable;
};

/**
 * 내용 리포의 작업 공간 목록. 라이브는 빠진다. 이름은 폴더 이름이고, 열 수 없는 것도 openable: false 로 싣는다.
 * 목록을 읽지 못했으면 null 이다
 */
export async function listWorkspaces(contentRoot: string): Promise<WorkspaceListJson | null> {
	const entries = await listWorktrees(contentRoot);
	return entries === null ? null : { workspaces: entries.map(entryJson) };
}

/** 열 수 있는 작업 공간의 이름. 브랜치의 마지막 커밋이 최근인 것부터다. 읽지 못했으면 빈 목록이다. */
export async function recentWorkspaces(contentRoot: string): Promise<string[]> {
	const entries = (await listWorktrees(contentRoot)) ?? [];
	const open = entries.filter((entry) => entry instanceof OpenableWorkspace);
	if (open.length === 0) return [];
	const refs = (await git(contentRoot, 'for-each-ref', '--sort=-committerdate', '--format=%(refname)', HEADS).catch(() => '')).split('\n');
	/** 분리된 HEAD처럼 차례를 모르는 것은 뒤로 보낸다. */
	const age = ({ branch }: OpenableWorkspace): number => {
		const at = refs.indexOf(HEADS + branchJson(branch));
		return at < 0 ? refs.length : at;
	};
	return open.toSorted((a, b) => age(a) - age(b)).map(({ name }) => name.text);
}

/**
 * 브라우저로 가는 작업 공간 목록(/workspaces.json). 부를 때마다 목록을 새로 읽고, 작업 공간을 열지 않는다(감시를 시작하지 않는다).
 * 기기의 경로를 싣지 않는다. 목록을 읽지 못했으면 빈 목록이 아니라 503 을 던진다
 */
export async function listWorkspacesForBrowser(contentRoot: string): Promise<BrowserWorkspaceListJson> {
	const entries = await listWorktrees(contentRoot);
	if (entries === null) error(503, '실험 목록을 불러오지 못했습니다.');
	return browserWorkspaceList(entries);
}
