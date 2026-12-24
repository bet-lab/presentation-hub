/** 폴더의 체크아웃은 보통 Git 한 번으로 읽고, 그 꼴로 답하지 않는 리포는 나눠 읽는다. 어느 쪽이든 답은 같아야 한다. */
import { mkdir, rename, symlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { cleanAll } from '../helpers/clean-all.ts';
import { contentRepo, type ContentRepo } from '../helpers/content-repo.ts';

const cleanups: (() => Promise<void>)[] = [];
let repo: ContentRepo;
let commonDir: string;

beforeEach(async () => {
	repo = await contentRepo();
	cleanups.push(repo.cleanup);
	commonDir = join(repo.root, '.git');
});
afterEach(() => cleanAll(cleanups.splice(0).toReversed()));

it('주 워크트리와 연결된 워크트리의 공용 폴더와 브랜치 이름을 준다', async () => {
	const tree = await repo.addWorktree('draft', 'topic/draft');
	expect(await readCheckout(repo.root)).toEqual({ commonDir, branch: 'main' });
	expect(await readCheckout(tree)).toEqual({ commonDir, branch: 'topic/draft' });
	const link = join(dirname(repo.root), 'link');
	await symlink(tree, link);
	expect(await readCheckout(link)).toEqual({ commonDir, branch: 'topic/draft' });
});

it('분리된 HEAD는 브랜치가 없고, 커밋이 없는 브랜치는 이름이 있다', async () => {
	expect(await readCheckout(await repo.addWorktree('loose', null))).toEqual({ commonDir, branch: null });
	const fresh = join(dirname(repo.root), 'fresh');
	await repo.git('init', '-q', '-b', 'first', fresh);
	expect(await readCheckout(fresh)).toEqual({ commonDir: join(fresh, '.git'), branch: 'first' });
});

it('이름 끝의 전각 공백도 이름의 일부다. 커밋이 있는 브랜치와 없는 브랜치가 같다', async () => {
	const branch = '초안\u3000';
	expect(await readCheckout(await repo.addWorktree('wide', branch))).toEqual({ commonDir, branch });
	const fresh = join(dirname(repo.root), 'fresh');
	await repo.git('init', '-q', '-b', branch, fresh);
	expect(await readCheckout(fresh)).toEqual({ commonDir: join(fresh, '.git'), branch });
});

it.each(['tag', 'branch'])('같은 이름의 태그나 HEAD라는 이름의 %s가 있어도 체크아웃한 브랜치를 준다', async (kind) => {
	await repo.git('update-ref', 'refs/tags/main', 'HEAD');
	await repo.git('update-ref', kind === 'tag' ? 'refs/tags/HEAD' : 'refs/heads/HEAD', 'HEAD');
	expect(await readCheckout(repo.root)).toEqual({ commonDir, branch: 'main' });
});

it('리포의 맨 위가 아니면 null이고, 맨 위인데 Git이 읽지 못하면 던진다', async () => {
	const plain = join(dirname(repo.root), 'plain');
	await mkdir(plain);
	for (const folder of [join(repo.root, 'decks'), commonDir, plain, join(plain, 'missing')]) {
		expect(await readCheckout(folder), folder).toBeNull();
	}
	await rename(join(commonDir, 'HEAD'), join(commonDir, 'HEAD.saved'));
	await expect(readCheckout(repo.root)).rejects.toMatchObject({ code: 128 });
});
