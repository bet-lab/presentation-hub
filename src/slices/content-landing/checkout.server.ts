/** 쓰기 허가를 받을 때의 워크트리와 실제로 바꿀 워크트리가 같은지 확인한다. */
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { gitText } from '../../platform/git.server.ts';
import { ObjectName } from './write.values.ts';

/** 쓰기 주체를 확인한 서버가 넘긴 실제 경로와 짧은 브랜치 이름이다. */
export type WriteTarget = { root: string; commonDir: string; branch: string; gitDir?: string };

/** 경로가 같아도 디렉터리를 바꿔치기하면 다른 체크아웃이다. */
export type Checkout = {
	root: string;
	commonDir: string;
	gitDir: string;
	ref: string;
	format: string;
	identity: string;
};

/** 상위 링크까지 푼 실제 경로만 허용한다. */
function directory(path: string): string {
	const stat = lstatSync(path, { bigint: true });
	if (!stat.isDirectory() || realpathSync.native(path) !== path) throw new Error('워크트리 경로가 달라졌습니다.');
	return stat.dev + ':' + stat.ino;
}

/** 연결된 워크트리의 등록 파일은 링크가 아닌 작은 일반 파일이다. */
function pointer(path: string): string {
	const stat = lstatSync(path);
	if (!stat.isFile() || stat.size > 8192 || stat.nlink !== 1) throw new Error('Git 등록 파일을 확인할 수 없습니다.');
	return readFileSync(path, 'utf8').replace(/\n$/, '');
}

/** .git과 연결된 관리 디렉터리가 서로 가리키는지 양방향으로 확인한다. */
function identity(root: string, gitDir: string, commonDir: string): string {
	const key = [root, gitDir, commonDir].map(directory).join('/');
	const marker = join(root, '.git');
	if (gitDir === commonDir) {
		if (gitDir !== marker) throw new Error('주 워크트리의 Git 폴더가 다릅니다.');
	} else {
		const link = pointer(marker);
		if (dirname(gitDir) !== join(commonDir, 'worktrees') || !link.startsWith('gitdir: ') ||
			resolve(root, link.slice(8)) !== gitDir ||
			resolve(gitDir, pointer(join(gitDir, 'gitdir'))) !== marker ||
			resolve(gitDir, pointer(join(gitDir, 'commondir'))) !== commonDir) {
			throw new Error('연결된 워크트리의 등록이 달라졌습니다.');
		}
	}
	return key;
}

/** 파일을 놓는 마지막 순간에도 동기적으로 확인한다. Git 명령 뒤의 await 틈을 줄인다. */
export function checkAnchor(site: Checkout): void {
	if (identity(site.root, site.gitDir, site.commonDir) !== site.identity ||
		pointer(join(site.gitDir, 'HEAD')) !== 'ref: ' + site.ref) throw new Error('쓰기 대상이 달라졌습니다.');
	const index = lstatSync(join(site.gitDir, 'index'), { throwIfNoEntry: false });
	if (index && (!index.isFile() || index.nlink !== 1)) throw new Error('워크트리 인덱스가 일반 파일이 아닙니다.');
}

/** 다른 뿌리, 분리된 HEAD, 지시한 브랜치 밖의 참조와 알 수 없는 객체 형식을 거절한다. */
export async function readHead(site: Checkout): Promise<ObjectName> {
	checkAnchor(site);
	const [root, admin, common, format, raw, ref, ...extra] = (await gitText(site.root, [
		'rev-parse', '--path-format=absolute', '--show-toplevel', '--absolute-git-dir', '--git-common-dir',
		'--show-object-format', 'HEAD', '--symbolic-full-name', 'HEAD'
	])).split('\n');
	const head = ObjectName.parse(raw, site.format);
	if (extra.length || root !== site.root || admin !== site.gitDir || common !== site.commonDir ||
		format !== site.format || ref !== site.ref || !head) throw new Error('쓰기 대상이 달라졌습니다.');
	checkAnchor(site);
	return head;
}

/** 허가받은 실제 위치와 브랜치에 고정한다. 허브와 같은 리포인지 등의 허가 판단은 이 호출 전에 끝낸다. */
export async function bindCheckout({ root, commonDir, branch, gitDir }: WriteTarget): Promise<Checkout> {
	const [admin, format] = (await gitText(root, ['rev-parse', '--absolute-git-dir', '--show-object-format'])).split('\n');
	if (!admin || !format || (gitDir !== undefined && gitDir !== admin)) throw new Error('Git 폴더가 다릅니다.');
	const site = { root, commonDir, gitDir: admin, ref: 'refs/heads/' + branch, format, identity: identity(root, admin, commonDir) };
	await readHead(site);
	return site;
}
