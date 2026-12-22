/** 현재 무시되는 로컬 파일이 규칙 교체 도중이나 끝에 기록 밖의 변경으로 나타나지 않아야 한다. */
import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { gitText } from '../../platform/git.server.ts';
import { checkAnchor, type Checkout } from './checkout.server.ts';
import { blob, ignoredFiles, type Tree } from './objects.server.ts';
import { locate, regularFile } from './worktree.server.ts';
import { WritePath } from './write.values.ts';

const rule = (name: string) => basename(name).toLowerCase() === '.gitignore';
const scope = (name: string) => name.slice(0, name.lastIndexOf('/') + 1);

/**
 * 규칙 파일의 원문만 별도 폴더에 둔다. 원래 Git 디렉터리의 info/exclude도 함께 적용한다.
 * 경로는 ./로 시작해 콜론도 이름으로 넘긴다. check-ignore는 literal pathspec 옵션을 받지 않는다.
 * 규칙을 하나씩 바꾸다가 처음으로 드러나는 이름들을 돌려준다.
 */
async function checkRules(site: Checkout, root: string, before: Tree, after: Tree, pending: string[]): Promise<string[]> {
	const ignored = await ignoredFiles(site);
	const roots = pending.map(scope);
	const local = ignored.filter(name => !before.has(name) && !after.has(name) && roots.some(dir => name.startsWith(dir)));
	if (!local.length) return [];
	const relevant = (name: string) => {
		const dir = scope(name);
		return local.some(file => file.startsWith(dir));
	};
	// 상대 경로로 설정한 저장소의 제외 파일도 원래 작업 폴더에서 읽는다.
	const excludes = await gitText(site.root, ['config', '--path', '--default=', '--get', 'core.excludesFile']);
	const args = excludes ? ['-c', 'core.excludesFile=' + resolve(site.root, excludes)] : [];
	checkAnchor(site);
	for (const name of new Set([...before.keys(), ...after.keys(), ...ignored].filter(rule))) {
		if (!relevant(name)) continue;
		const path = WritePath.parse(name);
		if (!path) {
			// 관리 폴더 내부의 규칙을 읽지 않는다. 그 폴더 자체가 계속 무시되어야 한다.
			local.push(dirname(name) + '/');
			continue;
		}
		const source = locate(site, path, false);
		const file = source && regularFile(source);
		if (file) {
			const target = join(root, name);
			mkdirSync(dirname(target), { recursive: true });
			writeFileSync(target, file.bytes, { flag: 'wx' });
		}
	}
	const input = local.map(name => './' + name + '\0').join('');
	for (const name of pending.filter(relevant)) {
		const entry = after.get(name);
		const file = join(root, name);
		if (entry) {
			mkdirSync(dirname(file), { recursive: true });
			writeFileSync(file, await blob(site, entry));
		} else unlinkSync(file);
		const matched = await gitText(site.root, [
			...args, '--work-tree=' + root, '--no-literal-pathspecs', 'check-ignore', '--no-index', '-z', '--stdin'
		], { input }).catch((error: unknown) => {
			// 일치하는 이름이 하나도 없으면 종료 코드 1이다. 그 밖의 실패는 확인하지 못한 것이다.
			if (error instanceof Error && 'code' in error && error.code === 1) return '';
			throw error;
		});
		const kept = new Set(matched.split('\0'));
		const exposed = local.filter(name => !kept.has('./' + name));
		if (exposed.length) return exposed;
	}
	return [];
}

/** 복구가 파일을 맞추는 순서대로 검사한다. 이미 맞춘 경로는 다시 적용하지 않는다. null이면 확인하지 못했다. */
export async function exposedFiles(site: Checkout, before: Tree, after: Tree, changes: string[]): Promise<string[] | null> {
	const pending = changes.filter(rule);
	if (!pending.length) return [];
	const root = await mkdtemp(join(tmpdir(), 'hub-ignore-'));
	try {
		return await checkRules(site, root, before, after, pending);
	} catch {
		return null;
	} finally {
		await rm(root, { recursive: true, force: true });
	}
}

/** 드러나는 이름이 없다고 확인했을 때만 교체를 허락한다. */
export async function keepsIgnored(site: Checkout, before: Tree, after: Tree, changes: string[]): Promise<boolean> {
	return (await exposedFiles(site, before, after, changes))?.length === 0;
}
