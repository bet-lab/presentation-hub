// 그림·영상을 들이는 명령과 그 본체(addMedia). 예제 내용을 git 리포로 만든 임시 내용 리포와 그 워크트리에서 본다.
// 허브 리포 노릇은 임시 리포가 한다(이 허브 리포에는 쓰지 않는다). 먼저 pnpm build 가 있어야 한다.
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { addMedia, openMediaShelf, type AddMediaJson } from '../../src/slices/media/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { HUB, isFile, listFiles, tempDir } from '../helpers/build.ts';
import { contentRepo, gitIn, type ContentRepo } from '../helpers/content-repo.ts';
import { linkContent, run } from '../helpers/hub-commands.ts';
import { startHub } from '../helpers/hub.ts';
import { worktreeChanges, worktreeSnapshot } from '../helpers/worktree.ts';

const MEDIA_ADD = join(HUB, 'build/media-add.js');

const cleanups: (() => Promise<void>)[] = [];
afterAll(async () => {
	for (const cleanup of cleanups.toReversed()) await cleanup();
});

const PNG_HEAD = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** mp4 의 첫 상자(ftyp isom) */
const MP4_HEAD = [0, 0, 0, 0x18, ...Buffer.from('ftypisom'), 0, 0, 2, 0, ...Buffer.from('isommp41')];

/** 머리만 그 형식이고 나머지는 무작위인 바이트. 부를 때마다 다른 매체다 */
const media = (head: number[], bytes = 2000): Buffer => Buffer.concat([Buffer.from(head), randomBytes(bytes)]);
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

async function repo(): Promise<ContentRepo> {
	const made = await contentRepo();
	cleanups.push(made.cleanup);
	return made;
}

/** 들일 파일을 두는 임시 폴더. 내용 리포 밖이다 */
async function files(entries: Record<string, Uint8Array | string>): Promise<{ dir: string; path(name: string): string }> {
	const tmp = await tempDir('ph-media-files-');
	cleanups.push(tmp.cleanup);
	for (const [name, bytes] of Object.entries(entries)) await writeFile(join(tmp.dir, name), bytes);
	return { dir: tmp.dir, path: (name) => join(tmp.dir, name) };
}

/** 허브 리포 노릇을 하는 임시 리포. 예제 내용 폴더(examples/content)를 가진다 */
async function fakeHubRepo(): Promise<{ root: string; example: string; git(...args: string[]): Promise<string> }> {
	const tmp = await tempDir('ph-media-hub-');
	cleanups.push(tmp.cleanup);
	const root = join(tmp.dir, 'hub');
	const example = join(root, 'examples/content');
	await mkdir(join(example, 'decks'), { recursive: true });
	await writeFile(join(example, 'package.json'), '{}\n');
	const git = gitIn(root);
	await git('init', '--quiet', '-b', 'main');
	await git('add', '--all');
	await git('commit', '--quiet', '-m', 'hub');
	return { root, example, git };
}

const add = (contentDir: string, paths: string[], o: { hubRoot?: string; source?: string | null } = {}): Promise<AddMediaJson> =>
	addMedia({ contentDir, hubRoot: o.hubRoot ?? HUB, files: paths, source: o.source ?? null }, { readCheckout });

const added = (result: AddMediaJson): Extract<AddMediaJson, { ok: true }> => {
	if (!result.ok) throw new Error(`들이지 못했다: ${result.message}`);
	return result;
};

const refused = (result: AddMediaJson): string => {
	if (result.ok) throw new Error('거절해야 하는데 들였다');
	return result.message;
};

const objectAt = (mediaDir: string, sha: string): string => join(mediaDir, 'objects', sha.slice(0, 2), sha);
const metaAt = (contentRoot: string, sha: string): string => join(contentRoot, 'media/meta', sha.slice(0, 2), `${sha}.json`);
const deviceMedia = (repoRoot: string): string => join(repoRoot, '.git/hub/media');

describe('매체 들이기', { timeout: 120_000 }, () => {
	it('들인 파일은 기기의 매체 폴더에 있고 워크트리에는 메타 파일만 생긴다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		const png = media(PNG_HEAD);
		const mp4 = media(MP4_HEAD, 300_000);
		const from = await files({ 'figure.png': png, 'clip.mp4': mp4 });
		const before = await worktreeSnapshot(draft);
		const result = added(await add(draft, [from.path('figure.png'), from.path('clip.mp4')]));

		expect(result.added).toEqual([
			{ name: 'figure.png', ref: `media:${sha256(png)}`, type: 'image/png', size: png.length },
			{ name: 'clip.mp4', ref: `media:${sha256(mp4)}`, type: 'video/mp4', size: mp4.length }
		]);
		const metas = [sha256(png), sha256(mp4)].map((sha) => `media/meta/${sha.slice(0, 2)}/${sha}.json`);
		expect(result.commit).toEqual(metas);
		// 바이트는 리포의 git 공용 폴더 아래 기기의 매체 폴더에 그대로 있다
		for (const bytes of [png, mp4]) {
			expect((await readFile(objectAt(deviceMedia(content.root), sha256(bytes)))).equals(bytes)).toBe(true);
		}
		// 워크트리에 생긴 것은 메타 파일 둘뿐이다. 매체 파일은 워크트리 어디에도 없다
		expect(worktreeChanges(before, await worktreeSnapshot(draft)).toSorted()).toEqual(
			metas.flatMap((path) => [`git status 에 새로 나타났다: ?? ${path}`, `새로 생겼다: ${path}`]).toSorted()
		);
		expect(await listFiles(join(draft, 'media/objects'))).toEqual(await listFiles(join(content.root, 'media/objects')));
		// 메타 파일은 바이트로 정해지는 값만 가진다
		expect(await readFile(metaAt(draft, sha256(png)), 'utf8')).toBe(
			`{\n\t"sha256": "${sha256(png)}",\n\t"size": ${png.length},\n\t"type": "image/png"\n}\n`
		);
		// 쓰는 중이던 임시 파일은 남지 않는다
		expect(await readdir(join(deviceMedia(content.root), 'tmp'))).toEqual([]);
	});

	it('같은 파일을 두 번 넣어도 메타 파일의 바이트가 같고, 있던 파일을 다시 쓰지 않는다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		const png = media(PNG_HEAD);
		const from = await files({ 'figure.png': png });
		const first = added(await add(draft, [from.path('figure.png')]));
		const sha = sha256(png);
		const metaBytes = await readFile(metaAt(draft, sha));
		const stamps = async (): Promise<number[]> =>
			[(await stat(metaAt(draft, sha))).mtimeMs, (await stat(objectAt(deviceMedia(content.root), sha))).mtimeMs, (await stat(metaAt(draft, sha))).ino];
		const before = await stamps();
		const second = added(await add(draft, [from.path('figure.png')]));
		expect(second).toEqual(first);
		expect((await readFile(metaAt(draft, sha))).equals(metaBytes)).toBe(true);
		expect(await stamps()).toEqual(before);
		expect(await readdir(join(deviceMedia(content.root), 'tmp'))).toEqual([]);
	});

	it('같은 바이트를 다른 이름으로 넣으면 같은 참조이고, 한 번에 넣어도 커밋에 담을 파일은 하나다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		const png = media(PNG_HEAD);
		const from = await files({ 'a.png': png, 'b.dat': png });
		const result = added(await add(draft, [from.path('a.png'), from.path('b.dat')]));
		// 형식은 파일 이름이 아니라 바이트에서 읽는다
		expect(result.added.map((item) => [item.name, item.ref, item.type])).toEqual([
			['a.png', `media:${sha256(png)}`, 'image/png'],
			['b.dat', `media:${sha256(png)}`, 'image/png']
		]);
		expect(result.commit).toHaveLength(1);
	});

	it('두 프로세스가 같은 파일을 함께 넣어도 온전하다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		// 쓰는 동안 겹치도록 큰 파일을 쓴다
		const big = media(MP4_HEAD, 24 * 1024 * 1024);
		const from = await files({ 'big.mp4': big });
		const sha = sha256(big);
		const runs = await Promise.all(
			[0, 1, 2, 3].map(() => run(process.execPath, [MEDIA_ADD, '--content', draft, from.path('big.mp4')], HUB))
		);
		for (const ran of runs) {
			expect(ran.code, ran.output).toBe(0);
			expect(ran.output).toContain(`media:${sha}\tvideo/mp4\t${big.length}\tbig.mp4`);
		}
		expect(sha256(await readFile(objectAt(deviceMedia(content.root), sha)))).toBe(sha);
		expect(JSON.parse(await readFile(metaAt(draft, sha), 'utf8'))).toEqual({ sha256: sha, size: big.length, type: 'video/mp4' });
		// 임시 파일도, 메타 파일 옆의 쓰다 만 파일도 남지 않는다
		expect(await readdir(join(deviceMedia(content.root), 'tmp'))).toEqual([]);
		expect(await readdir(join(draft, 'media/meta', sha.slice(0, 2)))).toEqual([`${sha}.json`]);
	});

	it('들인 매체는 라이브를 보는 허브와 새 워크트리에서 바로 읽힌다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		const hub = await startHub({ content: content.root });
		try {
			const png = media(PNG_HEAD);
			const sha = sha256(png);
			// 들이기 전에는 없는 매체다. 허브는 찾는 곳을 이때 정한다
			const absent = await fetch(`${hub.url}/media/${sha}`);
			expect(absent.status).toBe(404);
			await absent.body?.cancel();
			const from = await files({ 'figure.png': png });
			added(await add(draft, [from.path('figure.png')]));
			// 메타 파일은 draft 에만 있고 커밋하지도 않았다. 바이트는 기기의 매체 폴더에서 나간다
			const res = await fetch(`${hub.url}/media/${sha}`);
			expect(res.status, hub.output()).toBe(200);
			expect(res.headers.get('content-type')).toBe('image/png');
			expect(Buffer.from(await res.arrayBuffer()).equals(png)).toBe(true);
			// 그 뒤에 만든 워크트리에서도 그대로 읽힌다
			const fresh = await content.addWorktree('nested/fresh', 'fresh');
			const read = await openMediaShelf({ contentRoot: fresh, hubRoot: HUB }, { readCheckout }).read(sha);
			expect(read?.type).toBe('image/png');
			expect(Buffer.from(read?.bytes ?? []).equals(png)).toBe(true);
		} finally {
			await hub.close();
		}
	});

	it('두 브랜치가 저마다 매체를 넣어 합쳐도 충돌하지 않는다. 같은 바이트를 서로 다른 이름으로 넣어도 같다', async () => {
		const content = await repo();
		const left = await content.addWorktree('left', 'left');
		const right = await content.addWorktree('right', 'right');
		const [one, two, shared] = [media(PNG_HEAD), media(MP4_HEAD), media(PNG_HEAD)];
		const from = await files({ 'one.png': one, 'two.mp4': two, 'shared-left.png': shared, 'shared-right.png': shared });
		const commit = async (worktree: string, paths: string[]): Promise<void> => {
			const result = added(await add(worktree, paths));
			const git = gitIn(worktree);
			await git('add', '--', ...result.commit);
			await git('commit', '--quiet', '-m', 'media');
		};
		await commit(left, [from.path('one.png'), from.path('shared-left.png')]);
		await commit(right, [from.path('two.mp4'), from.path('shared-right.png')]);
		// 두 브랜치의 같은 매체는 메타 파일의 경로도 바이트도 같다
		const sharedMeta = `media/meta/${sha256(shared).slice(0, 2)}/${sha256(shared)}.json`;
		expect(await gitIn(left)('show', `left:${sharedMeta}`)).toBe(await gitIn(right)('show', `right:${sharedMeta}`));
		await gitIn(left)('merge', '--quiet', '--no-edit', 'right');
		expect(await gitIn(left)('status', '--porcelain')).toBe('');
		for (const bytes of [one, two, shared]) {
			expect(await isFile(metaAt(left, sha256(bytes))), sha256(bytes)).toBe(true);
			expect(await openMediaShelf({ contentRoot: left, hubRoot: HUB }, { readCheckout }).has(sha256(bytes))).toBe(true);
		}
	});

	it('받지 않는 형식이나 없는 파일이 하나라도 있으면 아무것도 쓰지 않는다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		const from = await files({ 'ok.png': media(PNG_HEAD), 'notes.txt': 'hello', 'page.html': '<html><svg></svg></html>' });
		const before = await worktreeSnapshot(draft);
		const mixed = refused(await add(draft, [from.path('ok.png'), from.path('notes.txt'), from.path('gone.png'), from.path('page.html')]));
		expect(mixed).toContain(`파일이 없거나 파일이 아니다: ${from.path('gone.png')}`);
		expect(mixed).toContain(`받지 않는 형식이다: ${from.path('notes.txt')}`);
		expect(mixed).toContain(`받지 않는 형식이다: ${from.path('page.html')}`);
		expect(mixed).toContain('png·jpeg·webp·avif·gif·svg');
		expect(mixed).not.toContain('ok.png');
		// 폴더를 파일로 넘긴 것도 같다
		expect(refused(await add(draft, [from.dir]))).toContain('파일이 없거나 파일이 아니다');
		expect(worktreeChanges(before, await worktreeSnapshot(draft))).toEqual([]);
		expect(await listFiles(join(content.root, '.git/hub'))).toEqual([]);
	});

	it('라이브, 워크트리의 하위 폴더, git 리포가 아닌 폴더, 없는 폴더에서는 거절하고 아무것도 쓰지 않는다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		const from = await files({ 'ok.png': media(PNG_HEAD) });
		const plain = await tempDir('ph-media-plain-');
		cleanups.push(plain.cleanup);
		const [liveBefore, draftBefore] = [await worktreeSnapshot(content.root), await worktreeSnapshot(draft)];

		// 라이브: main 을 체크아웃한 주 워크트리
		const live = refused(await add(content.root, [from.path('ok.png')]));
		expect(live).toContain('라이브');
		expect(live).toContain('워크트리에서 들인다');
		// main 이 아닌 워크트리라도 맨 위가 아니면 거절한다
		const nested = refused(await add(join(draft, 'decks'), [from.path('ok.png')]));
		expect(nested).toContain('워크트리의 맨 위가 아니라');
		expect(refused(await add(plain.dir, [from.path('ok.png')]))).toContain('워크트리의 맨 위가 아니라');
		expect(refused(await add(join(plain.dir, 'none'), [from.path('ok.png')]))).toContain('내용 폴더가 없거나 폴더가 아니다');
		// 내용 리포에는 출처 칸을 쓰지 않는다
		expect(refused(await add(draft, [from.path('ok.png')], { source: '직접 만든 것' }))).toContain('--source 는 허브의 예제 매체에만');

		expect(worktreeChanges(liveBefore, await worktreeSnapshot(content.root))).toEqual([]);
		expect(worktreeChanges(draftBefore, await worktreeSnapshot(draft))).toEqual([]);
		expect(await listFiles(join(content.root, '.git/hub'))).toEqual([]);
		expect(await listFiles(plain.dir)).toEqual([]);
	});

	it('허브 리포를 내용 폴더로 가리키면 주 체크아웃도 그 워크트리도 거절하고 아무것도 쓰지 않는다', async () => {
		const hub = await fakeHubRepo();
		const side = join(hub.root, '..', 'hub-side');
		await hub.git('worktree', 'add', '--quiet', '-b', 'side', side, 'main');
		const from = await files({ 'ok.png': media(PNG_HEAD) });
		const [mainBefore, sideBefore] = [await worktreeSnapshot(hub.root), await worktreeSnapshot(side)];
		for (const folder of [hub.root, side]) {
			const message = refused(await add(folder, [from.path('ok.png')], { hubRoot: hub.root }));
			expect(message, folder).toContain('허브 리포의 체크아웃이라');
		}
		// 그 워크트리를 허브로 삼아도(그 체크아웃에서 명령을 돌렸다) 주 체크아웃은 같은 리포다
		expect(refused(await add(hub.root, [from.path('ok.png')], { hubRoot: side }))).toContain('허브 리포의 체크아웃이라');
		expect(worktreeChanges(mainBefore, await worktreeSnapshot(hub.root))).toEqual([]);
		expect(worktreeChanges(sideBefore, await worktreeSnapshot(side))).toEqual([]);
		expect(await listFiles(join(hub.root, '.git/hub'))).toEqual([]);
	});

	it('허브 리포의 예제 내용 폴더에서는 그 폴더의 media/objects/ 에 쓰고 메타 파일에 출처를 적는다', async () => {
		const hub = await fakeHubRepo();
		const png = media(PNG_HEAD);
		const sha = sha256(png);
		const from = await files({ 'figure.png': png });
		// 출처가 없으면 쓰지 않는다
		expect(refused(await add(hub.example, [from.path('figure.png')], { hubRoot: hub.root }))).toContain('--source');
		expect(await hub.git('status', '--porcelain')).toBe('');

		const result = added(await add(hub.example, [from.path('figure.png')], { hubRoot: hub.root, source: '직접 만든 것' }));
		const paths = [`media/meta/${sha.slice(0, 2)}/${sha}.json`, `media/objects/${sha.slice(0, 2)}/${sha}`];
		expect(result.commit).toEqual(paths);
		expect((await readFile(objectAt(join(hub.example, 'media'), sha))).equals(png)).toBe(true);
		expect(await readFile(metaAt(hub.example, sha), 'utf8')).toBe(
			`{\n\t"sha256": "${sha}",\n\t"size": ${png.length},\n\t"type": "image/png",\n\t"source": "직접 만든 것"\n}\n`
		);
		// 예제 매체는 git 이 추적하는 자리에만 생긴다. 기기의 매체 폴더는 쓰지 않는다
		expect((await hub.git('status', '--porcelain', '--untracked-files=all')).trim().split('\n').toSorted()).toEqual(
			paths.map((path) => `?? examples/content/${path}`).toSorted()
		);
		expect(await listFiles(join(hub.root, '.git/hub'))).toEqual([]);
		expect(await readdir(join(hub.example, 'media/tmp'))).toEqual([]);
	});
});

describe('들이기 명령', { timeout: 120_000 }, () => {
	it('.hub/media-add 는 작업 폴더의 워크트리에 들이고, 참조·형식·크기·원래 이름과 커밋에 담을 파일을 찍는다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		await linkContent(draft);
		const png = media(PNG_HEAD);
		const svg = '<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"/>\n';
		const from = await files({ 'figure.png': png });
		// 상대 경로는 작업 폴더 기준이다
		await writeFile(join(draft, 'mark.svg'), svg);
		const ran = await run('./.hub/media-add', [from.path('figure.png'), 'mark.svg'], draft);
		expect(ran.code, ran.output).toBe(0);
		const [pngSha, svgSha] = [sha256(png), sha256(Buffer.from(svg))];
		expect(ran.output.split('\n')).toEqual([
			`media:${pngSha}\timage/png\t${png.length}\tfigure.png`,
			`media:${svgSha}\timage/svg+xml\t${Buffer.byteLength(svg)}\tmark.svg`,
			`커밋에 담을 파일(${draft} 기준):`,
			`  media/meta/${pngSha.slice(0, 2)}/${pngSha}.json`,
			`  media/meta/${svgSha.slice(0, 2)}/${svgSha}.json`,
			''
		]);
		expect(await isFile(objectAt(deviceMedia(content.root), pngSha))).toBe(true);
		expect(await isFile(metaAt(draft, svgSha))).toBe(true);
		// 커밋하지 않는다
		expect(await gitIn(draft)('log', '--oneline')).toBe(await content.git('log', '--oneline'));
	});

	it('허브 폴더에서 pnpm media:add --content 로도 들이고, 거절은 종료 코드 1, 쓰는 법은 2 다', async () => {
		const content = await repo();
		const draft = await content.addWorktree('draft', 'draft');
		const png = media(PNG_HEAD);
		const from = await files({ 'figure.png': png, 'notes.txt': 'hello' });
		const ok = await run('pnpm', ['--silent', 'media:add', '--content', draft, from.path('figure.png')], HUB);
		expect(ok.code, ok.output).toBe(0);
		expect(ok.output).toContain(`media:${sha256(png)}\timage/png`);
		const live = await run('pnpm', ['--silent', 'media:add', `--content=${content.root}`, from.path('figure.png')], HUB);
		expect(live.code).toBe(1);
		expect(live.output).toContain('라이브');
		const unsupported = await run('pnpm', ['--silent', 'media:add', '--content', draft, from.path('notes.txt')], HUB);
		expect(unsupported.code).toBe(1);
		expect(unsupported.output).toContain('받지 않는 형식이다');
		for (const args of [[], ['--content', draft], ['--content'], ['--unknown', from.path('figure.png')], ['--source', '', from.path('figure.png')]]) {
			const usage = await run('pnpm', ['--silent', 'media:add', ...args], HUB);
			expect(usage.code, args.join(' ')).toBe(2);
			expect(usage.output, args.join(' ')).toContain('쓰는 법:');
		}
	});
});
