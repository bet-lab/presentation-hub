/**
 * 옛 커밋에서 파일을 꺼내지 못하는 묶은 장면. 이름이 부딪히거나 객체가 없거나 다르면 그 파일에 닿는 장면만 빼고, 기기의 사정으로 Git 이
 * 실패하면 어느 장면의 잘못으로도 적지 않는다.
 */
import { existsSync } from 'node:fs';
import { copyFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { readBlobs } from '../../src/platform/git-blobs.server.ts';
import { gitBytes } from '../../src/platform/git.server.ts';
import { deckJson } from '../helpers/decks.ts';
import { built, pinnedRepo, sceneSvelte, sceneTs, segment, withTake, type PinnedRepo } from '../helpers/pinned.ts';

const { read, real } = vi.hoisted(() => ({
	read: vi.fn<(...args: Parameters<typeof readBlobs>) => ReturnType<typeof readBlobs>>(), real: {} as { read?: typeof readBlobs }
}));
vi.mock('../../src/platform/git-blobs.server.ts', async (original) => {
	const blobs = await original<typeof import('../../src/platform/git-blobs.server.ts')>();
	real.read = blobs.readBlobs;
	return { ...blobs, readBlobs: read };
});
beforeEach(() => {
	read.mockReset().mockImplementation((...args) => {
		if (!real.read) throw new Error('Git 객체를 읽는 함수를 아직 불러오지 않았다');
		return real.read(...args);
	});
});

const words = (text: string): string => `export const words = '${text}';\n`;
const scene = (id: string, script = "import { words } from './words.ts';"): Record<string, string> => ({
	[`scenes/${id}/scene.ts`]: sceneTs(id), [`scenes/${id}/Scene.svelte`]: sceneSvelte(`${id} {words}`, script)
});
const PNG = "import mark from './mark.png'; const words = mark;";
const [composed, apart] = ['NFC', 'NFD'].map((form) => '글.ts'.normalize(form));
const NAMES = ['fine', 'cased', 'jamo', 'twice', 'missing', 'holed', 'changed', 'swapped', 'torn'];

let repo: PinnedRepo;
let at = '';
/** 이 기기가 대소문자나 자모만 다른 두 이름을 한 파일로 보는가 */
const folds = async (a: string, b: string): Promise<boolean> => {
	await writeFile(join(repo.dir, a), '');
	return existsSync(join(repo.dir, b));
};
const blob = async (text: string): Promise<string> =>
	(await gitBytes(repo.root, ['hash-object', '-w', '--stdin'], { input: text })).toString().trim();
/** 이름을 고치지 않고 인덱스에 바로 넣는다. macOS 의 폴더에는 이런 두 파일을 함께 둘 수 없다 */
const git = (...args: string[]) => repo.git('-c', 'core.ignorecase=false', '-c', 'core.precomposeunicode=false', ...args);
const stage = async (path: string, text: string): Promise<void> => {
	await git('update-index', '--add', '--cacheinfo', `100644,${await blob(text)},${path}`);
};
const tree = async (text: string): Promise<string> => (await gitBytes(repo.root, ['mktree'], { input: text })).toString().trim();
const objectFile = async (path: string): Promise<string> => {
	const oid = (await repo.git('rev-parse', `${at}:${path}`)).trim();
	return join(repo.root, '.git/objects', oid.slice(0, 2), oid.slice(2));
};
const deck = (...segments: object[]): string => deckJson({ id: 'talk', title: '시험 덱', segments });
const failures = (reply: Awaited<ReturnType<PinnedRepo['build']>>) =>
	new Map(built(reply).manifest.failedPins?.map(({ name, message }) => [name.split('@')[0], message]));

beforeAll(async () => {
	repo = await pinnedRepo();
	await repo.put({
		...scene('fine'), 'scenes/fine/words.ts': words('성한 글'),
		...scene('cased'), ...scene('jamo', `import { words } from './${composed}';`), ...scene('twice'),
		...scene('missing'), 'scenes/missing/words.ts': words('사라진 글'),
		...scene('holed', PNG), 'scenes/holed/mark.png': '사라진 그림',
		...scene('changed', PNG), 'scenes/changed/mark.png': '달라진 그림',
		...scene('swapped'), 'scenes/swapped/words.ts': words('달라진 글'),
		...scene('torn'), 'scenes/torn/words.ts': words('깨진 글')
	});
	await git('add', '--all');
	await stage('scenes/cased/words.ts', words('소문자'));
	await stage('scenes/cased/Words.ts', words('대문자'));
	await stage(`scenes/jamo/${composed}`, words('합친 이름'));
	await stage(`scenes/jamo/${apart}`, words('풀어 적은 이름'));
	await git('commit', '--quiet', '-m', '내용');
	// 같은 이름이 두 번 든 트리는 어느 파일 시스템에서도 부딪힌다
	const entries = async (path: string) => (await git('ls-tree', path)).split('\n').filter(Boolean);
	const doubled = await Promise.all(['앞', '뒤'].map(async (text) => `100644 blob ${await blob(words(text))}\twords.ts`));
	const twice = await tree([...await entries('HEAD:scenes/twice'), ...doubled, ''].join('\n'));
	const scenes = await tree([...(await entries('HEAD:scenes')).filter((line) => !line.endsWith('\ttwice')), `040000 tree ${twice}\ttwice`, ''].join('\n'));
	const top = await tree([...(await entries('HEAD')).filter((line) => !line.endsWith('\tscenes')), `040000 tree ${scenes}\tscenes`, ''].join('\n'));
	at = (await git('commit-tree', top, '-p', 'HEAD', '-m', '이름이 겹친 내용')).trim();

	for (const path of ['scenes/missing/words.ts', 'scenes/holed/mark.png']) await rm(await objectFile(path));
	// 이름과 내용이 다른 객체, 객체의 꼴이 아닌 파일
	const other = await objectFile('scenes/fine/words.ts');
	for (const path of ['scenes/changed/mark.png', 'scenes/swapped/words.ts', 'scenes/torn/words.ts']) {
		const file = await objectFile(path);
		await rm(file);
		if (path.includes('torn')) await writeFile(file, '객체가 아닌 글');
		else await copyFile(other, file);
	}
	await repo.put({
		...Object.fromEntries(NAMES.map((id) => [`scenes/${id}/Scene.svelte`, sceneSvelte(`고친 ${id}`)])),
		'decks/talk/deck.json': deck(...NAMES.map((id) => segment(id, { scene: `${id}@${at}` })))
	});
}, 60_000);
afterAll(() => repo?.cleanup());

describe('꺼낼 수 없는 파일이 있는 옛 커밋', () => {
	it('이름이 부딪히거나 객체를 읽지 못하는 파일에 닿는 장면만 빼고 나머지를 짓는다', async () => {
		const reply = await repo.build();
		const failed = failures(reply);
		// 두 이름을 나눠 두는 기기에서는 둘 다 꺼내 짓는다
		const folded = [...await folds('case', 'CASE') ? ['cased'] : [], ...await folds('가'.normalize('NFC'), '가'.normalize('NFD')) ? ['jamo'] : []];
		const lost = ['changed', 'holed', 'missing', 'swapped', 'torn', 'twice', ...folded];
		expect([...failed.keys()].sort()).toEqual(lost.sort());
		expect(Object.keys(built(reply).manifest.scenes).filter((name) => name.includes('@')))
			.toEqual(NAMES.filter((id) => !lost.includes(id)).sort().map((id) => `${id}@${at}`));
		for (const id of ['twice', ...folded]) expect(failed.get(id), id).toMatch(/scenes\/.+ 파일을 꺼내지 못했습니다\. .*이름/);
		for (const id of ['changed', 'holed', 'missing', 'swapped', 'torn']) expect(failed.get(id), id).toMatch(/scenes\/.+ 파일을 저장소에서 읽지 못했습니다/);
		for (const message of failed.values()) expect(message).not.toContain(repo.dir);
	}, 60_000);

	it('쓰지 않는 버전이 커밋만 적은 장면도 같다', async () => {
		const text = deck(...['fine', 'missing', 'swapped', 'torn'].map((id) => withTake(id, id, { scene: id, at })));
		await repo.put({ 'decks/talk/deck.json': text });
		const reply = await repo.build();
		expect([...failures(reply).keys()]).toEqual(['missing', 'swapped', 'torn']);
		expect(Object.keys(built(reply).manifest.scenes)).toContain(`fine@${at}`);
	}, 60_000);

	it('없던 객체를 받아 오면 다시 짓는다', async () => {
		await repo.put({ 'decks/talk/deck.json': deck(segment('one', { scene: `missing@${at}` })) });
		expect([...failures(await repo.build()).keys()]).toEqual(['missing']);
		await blob(words('사라진 글'));
		const { manifest } = built(await repo.build());
		expect(manifest.failedPins).toBeUndefined();
		expect(Object.keys(manifest.scenes)).toContain(`missing@${at}`);
	}, 60_000);
});

describe('기기의 사정으로 Git 이 실패할 때', () => {
	const killed = () => Object.assign(new Error('Command failed: git cat-file --batch'), { code: null, killed: true, signal: 'SIGTERM' });

	it('한 번이면 다시 읽어 짓고, 늘 그러면 빌드를 거절하고 세대를 남기지 않는다', async () => {
		await repo.put({ 'decks/talk/deck.json': deck(segment('one', { scene: `fine@${at}` })) });
		const cache = { cacheDir: join(repo.dir, 'cache-git') };
		read.mockImplementation(() => { throw killed(); });
		expect(await repo.build(cache)).toMatchObject({ ok: false, interrupted: 'resources', errors: [{ rule: 'compile-failed' }] });
		expect(await readdir(join(cache.cacheDir, 'generations')).catch(() => [])).toEqual([]);

		read.mockReset().mockImplementationOnce(() => { throw killed(); }).mockImplementation((...args) => {
			if (!real.read) throw new Error('Git 객체를 읽는 함수를 아직 불러오지 않았다');
			return real.read(...args);
		});
		expect(built(await repo.build(cache)).manifest.failedPins).toBeUndefined();
	}, 60_000);
});
