/** 쓰기 허가를 받을 때의 워크트리와 실제로 바꿀 워크트리가 같은지 확인한다. */
import { lstatSync, readFileSync, realpathSync, type BigIntStats } from 'node:fs';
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

/** 이름이 다른 파일로 바뀌는 순간을 잇달아 만나도 끝낼 횟수다. 쉬지 않고 바꿔도 한 번에 걸리는 비율은 Linux에서 5%쯤이다. */
export const REPLACED_TRIES = 10;

/**
 * Git은 인덱스와 HEAD를 새 파일로 통째로 바꾼다. 이름을 찾은 뒤 상태를 읽기 전에 바뀌면 이름을 잃은 옛 파일의 상태가 오고,
 * 그 링크 수는 0이다. 이름은 이미 새 파일을 가리키므로 다시 읽는다. 새 파일의 검사는 호출자가 똑같이 한다.
 */
export function statNamed(path: string): BigIntStats | undefined {
	for (let left = REPLACED_TRIES; ; left--) {
		const stat = lstatSync(path, { bigint: true, throwIfNoEntry: false });
		if (stat?.nlink !== 0n || left === 1) return stat;
	}
}

/** 연결된 워크트리의 등록 파일은 링크가 아닌 작은 일반 파일이다. */
function pointer(path: string): string {
	const stat = statNamed(path);
	if (!stat?.isFile() || stat.size > 8192n || stat.nlink !== 1n) throw new Error('Git 등록 파일을 확인할 수 없습니다.');
	return readFileSync(path, 'utf8').replace(/\n$/, '');
}

/** .git과 연결된 관리 디렉터리가 서로 가리키는지 양방향으로 확인한다. */
export function checkoutIdentity(root: string, gitDir: string, commonDir: string): string {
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
export function checkAnchor(site: Omit<Checkout, 'format'>): void {
	if (checkoutIdentity(site.root, site.gitDir, site.commonDir) !== site.identity ||
		pointer(join(site.gitDir, 'HEAD')) !== 'ref: ' + site.ref) throw new Error('쓰기 대상이 달라졌습니다.');
	const index = statNamed(join(site.gitDir, 'index'));
	if (index && (!index.isFile() || index.nlink !== 1n)) throw new Error('워크트리 인덱스가 일반 파일이 아닙니다.');
}

/**
 * 다른 뿌리, 분리된 HEAD, 지시한 브랜치 밖의 참조, 커밋이 아닌 것을 가리키는 브랜치와 알 수 없는 객체 형식을 거절한다. Git에 묻기 앞뒤로
 * 실제 파일도 대조한다.
 */
async function readSite(site: Omit<Checkout, 'format'>): Promise<{ format: string; head: ObjectName }> {
	checkAnchor(site);
	const [root, admin, common, format, raw, commit, ref, ...extra] = (await gitText(site.root, [
		'rev-parse', '--path-format=absolute', '--show-toplevel', '--absolute-git-dir', '--git-common-dir',
		'--show-object-format', 'HEAD', 'HEAD^{commit}', '--symbolic-full-name', 'HEAD'
	])).split('\n');
	const head = ObjectName.parse(raw, format);
	if (extra.length || root !== site.root || admin !== site.gitDir || common !== site.commonDir ||
		ref !== site.ref || !head || commit !== raw) throw new Error('쓰기 대상이 달라졌습니다.');
	checkAnchor(site);
	return { format, head };
}

/** 고정한 워크트리의 지금 커밋을 읽는다. 위치나 브랜치, 객체 형식이 달라졌으면 읽지 않는다. */
export async function readHead(site: Checkout): Promise<ObjectName> {
	const { format, head } = await readSite(site);
	if (format !== site.format) throw new Error('쓰기 대상이 달라졌습니다.');
	return head;
}

/**
 * 허가받은 실제 위치와 브랜치에 고정한다. 허브와 같은 리포인지 등의 허가 판단은 이 호출 전에 끝낸다. 호출자가 확인한
 * 관리 디렉터리를 넘기면 그 값에 묶은 뒤 한 번의 조회로 위치·브랜치·커밋을 함께 대조한다.
 */
export async function bindCheckout({ root, commonDir, branch, gitDir }: WriteTarget): Promise<Checkout> {
	const admin = gitDir ?? await gitText(root, ['rev-parse', '--absolute-git-dir']);
	const site = { root, commonDir, gitDir: admin, ref: 'refs/heads/' + branch, identity: checkoutIdentity(root, admin, commonDir) };
	return { ...site, format: (await readSite(site)).format };
}
