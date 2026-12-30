/** 브랜치는 한 번만 읽고, 병합은 객체 저장소만 공유하는 임시 Git 저장소에서 한다. */
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { devNull, tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { authorEnvironment, HUB_EMAIL, HUB_NAME } from '../../platform/editor.server.ts';
import { apartFinals } from './final-merge.server.ts';
import { readMerged, type StrayFile } from './merged-deck.server.ts';
import type { Sides } from './merged-deck.wire.ts';

const run = promisify(execFile);
/** 한쪽이 덱 폴더의 이름을 바꾼 동안 다른 쪽이 옛 폴더에 더한 파일은 새 폴더로 들어간다. */
export const RENAMED_FOLDERS = 'merge.directoryRenames=true';

/**
 * ref나 파일은 바꾸지 않는다. 성공의 commit은 기존 조상 관계에 따라 입력 중 하나일 수도 있다. 성공의 strays는 lines로 부른 호출자가 스스로
 * 막아야 하는 덱이다.
 */
export type MergeReport = { commit: string; problem: null; strays?: StrayFile[] } | { commit: null; problem: 'invalid' | 'unrelated' } |
	({ commit: null } & Conflict);
/**
 * base는 합칠 때 기준으로 삼은 공통 조상의 커밋이다. paths는 합칠 수 없는 파일이고, strays는 그 가운데 고친 것이 제자리에 들어가지 않았는데
 * Git이 그 자리를 충돌로 내지 않은 덱이다.
 */
type Conflict = { problem: 'merge'; base: string; paths: string[]; strays: StrayFile[]; removedThemes?: string[] };

/**
 * 호스트의 Git 환경, 사용자 설정과 원격 전송을 물려받지 않는다. 허용하지 않은 종료와 신호는 예외다. input은 표준 입력이고, 출력과 같은
 * encoding으로 오간다.
 */
function repository(cwd: string, objects?: string) {
	const env = {
		PATH: process.env.PATH, LC_ALL: 'C', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: devNull,
		GIT_ATTR_NOSYSTEM: '1', GIT_NO_REPLACE_OBJECTS: '1', GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '',
		GIT_OBJECT_DIRECTORY: objects, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', ...authorEnvironment()
	};
	return async (args: string[], allowed: number[] = [], input = '', encoding: 'utf8' | 'latin1' = 'utf8') => {
		try {
			const running = run('git', [
				'-c', RENAMED_FOLDERS, '-c', 'core.hooksPath=' + devNull, '-c', 'gc.auto=0', '-c', 'maintenance.auto=false',
				'-c', 'user.name=' + HUB_NAME, '-c', 'user.email=' + HUB_EMAIL, ...args
			], { cwd, env, encoding, timeout: 30_000, maxBuffer: 16 * 1024 * 1024 });
			// 다 읽기 전에 끝난 명령의 실패는 종료 코드로 안다.
			running.child.stdin?.on('error', () => {}).end(input, encoding);
			const result = await running;
			return { exit: 0, out: result.stdout.replace(/\n$/, ''), err: result.stderr };
		} catch (cause) {
			if (!(cause instanceof Error && 'code' in cause && typeof cause.code === 'number' &&
				allowed.includes(cause.code) && 'stdout' in cause && 'stderr' in cause)) throw cause;
			return { exit: cause.code, out: String(cause.stdout), err: String(cause.stderr) };
		}
	};
}

/** 일반 로컬 실험만 고른다. 짧은 이름에 Git의 @{-1} 해석을 적용하지 않고 전체 ref의 이름·별칭·OID를 한 번에 읽는다. */
export async function readExperiment(root: string, branch: string): Promise<string | null> {
	if (typeof branch !== 'string' || !branch || Buffer.byteLength(branch) > 4096 || !branch.isWellFormed() ||
		branch.includes('\0') || branch.startsWith('-') || branch.startsWith('refs/') ||
		['main', 'HEAD', '@'].includes(branch)) return null;
	const git = repository(root);
	const ref = 'refs/heads/' + branch;
	if ((await git(['check-ref-format', ref], [1])).exit !== 0) return null;
	const line = await git(['for-each-ref', '--count=1', '--format=%(refname)%00%(symref)%00%(objectname)', ref]);
	const [name, alias, oid] = line.out.split('\0');
	return name === ref && alias === '' && oid ? oid : null;
}

/** 격리 저장소에서 실행하는 명령이다. 이 저장소에는 이름으로 풀 실험 브랜치가 없다. */
type Git = ReturnType<typeof repository>;

/** 이력이 이어지는지는 부르기 전에 본다. 공통 조상끼리는 이어지지 않아도 Git의 병합처럼 빈 트리를 조상으로 합친다. */
const UNJOINED = '--allow-unrelated-histories';

/**
 * 합친 트리와 충돌한 파일의 이름이다. 충돌한 글은 표시가 남은 채로 트리에 든다. 2.36부터 쓸 수 있는 분리된 작업 트리 병합으로 대체한다.
 * 지원되는 명령의 실패를 다시 시도하지 않는다.
 */
async function mergeTree(git: Git, ours: string, theirs: string): Promise<{ tree: string; paths: string[] }> {
	const help = await git(['merge-tree', '-h'], [129]);
	if ((help.out + help.err).includes('--write-tree')) {
		const merged = await git(['merge-tree', '--write-tree', '-z', '--name-only', '--no-messages', UNJOINED, ours, theirs], [1]);
		const [tree, ...paths] = merged.out.split('\0').slice(0, -1);
		return { tree, paths: merged.exit === 0 ? [] : paths };
	}
	await git(['checkout', '--quiet', '--detach', ours]);
	const merged = await git(['merge', '--no-ff', '--no-commit', '--no-edit', UNJOINED, theirs], [1]);
	const unmerged = (await git(['ls-files', '--unmerged', '-z'])).out.split('\0').slice(0, -1);
	if (merged.exit !== 0 && !unmerged.length) throw new Error('격리한 작업 트리에서 Git 병합을 마치지 못했다.');
	if (unmerged.length) await git(['add', '--all']);
	const tree = (await git(['write-tree'])).out;
	await git(['reset', '--quiet', '--hard']);
	return { tree, paths: [...new Set(unmerged.map((line) => line.slice(line.indexOf('\t') + 1)))] };
}

/**
 * 공통 조상을 알고 두 커밋을 합친다. 최종본은 폴더째 고르고, 두 쪽이 다르게 바꾼 최종본은 트리에서 빼고 충돌로 답한다. between이면 공통
 * 조상끼리 합치는 것이라, 그런 최종본도 두 쪽의 것을 함께 담아 트리에 남긴다.
 */
async function mergeSides(git: Git, sides: Sides<string>, between = false): Promise<{ tree: string; paths: string[] }> {
	const apart = await apartFinals(async (args, input) => (await git(args, [], input, 'latin1')).out, sides);
	const { ours, theirs } = apart?.commits ?? sides;
	const { tree, paths } = await mergeTree(git, ours, theirs);
	return apart ? { tree: await apart.join(tree, between), paths: [...paths, ...apart.crossed] } : { tree, paths };
}

/** Git은 삭제한 테마의 파일을 닮은 새 테마로 옮길 수 있다. 원래 폴더에서 고친 파일을 병합 전에 가린다. */
async function themeConflicts(git: Git, sides: Sides<string>): Promise<string[]> {
	async function files(commit: string) {
		const rows = (await git(['ls-tree', '-r', '-z', commit, '--', 'themes'])).out.split('\0').slice(0, -1);
		const folders = new Map<string, Map<string, string>>();
		for (const row of rows) {
			const tab = row.indexOf('\t');
			const path = row.slice(tab + 1);
			const id = /^themes\/([^/]+)\//.exec(path)?.[1];
			if (!id) continue;
			const entries = folders.get(id) ?? new Map<string, string>();
			entries.set(path, row.slice(0, tab));
			folders.set(id, entries);
		}
		return folders;
	}
	const [base, ours, theirs] = await Promise.all([sides.base, sides.ours, sides.theirs].map(files));
	const conflicts: string[] = [];
	for (const [id, original] of base) {
		if (ours.has(id) === theirs.has(id)) continue;
		const kept = ours.get(id) ?? theirs.get(id);
		if (!kept) continue;
		for (const path of new Set([...kept.keys(), ...original.keys()])) {
			if (kept.get(path) !== original.get(path)) conflicts.push(path);
		}
	}
	return conflicts.sort();
}

/**
 * 두 커밋의 공통 조상이다. 두 기기가 서로 엇갈려 합친 이력에는 여럿이다. Git의 병합처럼 그것들을 먼저 합친 커밋을 조상으로 쓴다. 이력이
 * 이어지지 않으면 null이다.
 */
async function ancestorOf(git: Git, ours: string, theirs: string): Promise<string | null> {
	const bases = await git(['merge-base', '--all', ours, theirs], [1]);
	if (bases.exit === 1) return null;
	const [first, ...rest] = bases.out.split('\n');
	let base = first;
	for (const other of rest) {
		const from = await ancestorOf(git, base, other);
		const { tree } = await (from === null ? mergeTree(git, base, other) : mergeSides(git, { base: from, ours: base, theirs: other }, true));
		base = (await git(['commit-tree', tree, '-p', base, '-p', other, '-m', 'Merge common ancestors'])).out;
	}
	return base;
}

/** 두 전체 OID의 형식과 실제 객체를 확인한다. 태그가 커밋으로 풀려도 원래 OID와 다르므로 거절한다. */
async function isCommit(git: Git, oid: string): Promise<boolean> {
	const result = await git(['rev-parse', '--verify', '--quiet', oid + '^{commit}'], [1]);
	return result.exit === 0 && result.out === oid;
}

/** 합친 트리에서 파일을 옮긴다. 격리한 저장소의 인덱스를 쓴다. */
async function relocate(git: Git, tree: string, files: Awaited<ReturnType<typeof readMerged>>['left']): Promise<string> {
	if (!files.length) return tree;
	await git(['read-tree', tree]);
	const rows = files.flatMap(({ from, to, entry: { mode, oid } }) => ['0 ' + '0'.repeat(oid.length) + '\t' + from, mode + ' ' + oid + '\t' + to]);
	await git(['update-index', '-z', '--index-info'], [], rows.map((row) => row + '\0').join(''));
	return (await git(['write-tree'])).out;
}

/**
 * root는 쓰기 권한을 확인한 내용 저장소다. 이미 포함된 커밋과 앞당기기는 새 커밋을 만들지 않는다.
 * 갈라진 경우에만 두 부모를 순서대로 기록한다. 실패해도 라이브의 HEAD·인덱스·작업 트리를 사용하지 않는다.
 * 충돌 없이 합쳐져도 고친 것이 다른 버전이나 다른 구간에 붙은 덱이 있으면 충돌로 답한다. 다른 충돌이 있을 때도 그런 덱을 함께 알린다.
 * decks가 checked면 합친 덱을 뒤에서 읽어 보는 호출자라, 양쪽과 합친 결과를 모두 읽을 수 없는 덱은 그 검사에 맡긴다. lines면 어긋난 덱이
 * 있어도 줄대로 합친 결과를 함께 준다.
 */
export async function mergeCommits(
	{ root, ours, theirs, decks = 'strict' }: { root: string; ours: string; theirs: string; decks?: 'strict' | 'checked' | 'lines' }
): Promise<MergeReport> {
	const live = repository(root);
	const format = (await live(['rev-parse', '--show-object-format'])).out;
	if (format !== 'sha1' && format !== 'sha256') throw new Error('Git 객체 형식을 읽지 못했다.');
	const oid = format === 'sha1' ? /^[0-9a-f]{40}$/ : /^[0-9a-f]{64}$/;
	if (typeof ours !== 'string' || typeof theirs !== 'string' || !oid.test(ours) || !oid.test(theirs)) {
		return { commit: null, problem: 'invalid' };
	}
	const objects = (await live(['rev-parse', '--path-format=absolute', '--git-path', 'objects'])).out;
	const scratch = await mkdtemp(join(tmpdir(), 'hub-merge-'));
	try {
		await repository(scratch)(['init', '--quiet', '--template=', '--object-format=' + format]);
		const git = repository(scratch, objects);
		if (!(await isCommit(git, ours)) || !(await isCommit(git, theirs))) return { commit: null, problem: 'invalid' };
		const base = await ancestorOf(git, ours, theirs);
		if (base === null) return { commit: null, problem: 'unrelated' };
		if (base === theirs) return { commit: ours, problem: null };
		if (base === ours) return { commit: theirs, problem: null };
		const conflicts = await themeConflicts(git, { base, ours, theirs });
		if (conflicts.length) {
			const removedThemes = [...new Set(conflicts.map((path) => path.split('/')[1]))];
			return { commit: null, problem: 'merge', base, paths: conflicts, strays: [], removedThemes };
		}
		const { tree, paths } = await mergeSides(git, { base, ours, theirs });
		if (!oid.test(tree)) throw new Error('Git 병합 트리를 읽지 못했다.');
		const { strays: found, left } = await readMerged(async (args) => (await git(args)).out, { base, ours, theirs, merged: tree }, new Set(paths));
		const strays = found.filter(({ unread }) => decks === 'strict' || !unread);
		if (paths.length || (strays.length && decks !== 'lines')) {
			return { commit: null, problem: 'merge', base, paths: [...new Set([...paths, ...strays.map(({ path }) => path)])].sort(), strays };
		}
		const commit = (await git(['commit-tree', await relocate(git, tree, left), '-p', ours, '-p', theirs, '-m', 'Merge content changes'])).out;
		if (!oid.test(commit)) throw new Error('Git 병합 커밋을 읽지 못했다.');
		return { commit, problem: null, ...(strays.length && { strays }) };
	} finally {
		await rm(scratch, { recursive: true, force: true });
	}
}
