/** 화면에는 고정한 문구로만 답하고, 실패의 이유는 서버 로그에만 남는다. */
import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { gitText } from '../../src/platform/git.server.ts';
import { withFailureLog } from '../../src/slices/content-landing/failure-log.server.ts';
import { createWriteService } from '../../src/slices/content-landing/index.server.ts';
import { deckSaveApi } from '../../src/slices/deck-editing/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { cleanAll } from '../helpers/clean-all.ts';
import { tempDir } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';

it('인덱스를 읽을 수 없으면 같은 503과 막힌 검토로 답하고, 로그에는 실패한 Git 명령을 경로 없이 한 번씩 남긴다', async () => {
	const { dir, cleanup } = await tempDir('ph-read-failure-');
	const close = [cleanup];
	onTestFinished(async () => {
		await cleanAll(close.toReversed());
		vi.unstubAllEnvs();
		vi.restoreAllMocks();
	});
	vi.stubEnv('HOME', dir);
	vi.stubEnv('XDG_CONFIG_HOME', dir);
	const [hubRoot, contentRoot] = await Promise.all(['hub', 'live'].map(async (name) => {
		const root = join(dir, name);
		const git = gitIn(root);
		await mkdir(join(root, 'decks/book'), { recursive: true });
		await git('init', '-q', '-b', 'main');
		await writeFile(join(root, 'decks/book/deck.json'), '{}');
		await git('add', '.');
		await git('commit', '-qm', 'seed');
		return root;
	}));
	const unused = async () => { throw new Error('조회가 장면 목록을 읽었습니다.'); };
	const service = createWriteService({ hubRoot, contentRoot }, {
		readCheckout, listWorkspaces: async () => ({ workspaces: [] }), validate: async () => true,
		decks: { ...deckSaveApi(unused, unused), workspaceChanged: vi.fn(), workspaceSaved: vi.fn() }
	}, { testResources: false });
	close.push(service.close);
	expect(await service.ready).toEqual({});
	const deck = () => service.decks(new Request('http://hub.example/api/decks/book'), { id: 'book' });
	expect((await deck()).status).toBe(200);

	const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
	const index = join(contentRoot, '.git/index');
	await chmod(index, 0o000);
	expect((await deck()).status).toBe(503);
	expect((await deck()).status).toBe(503);
	expect(await (await service.review(new Request('http://hub.example/api/hub/write-review'))).json()).toMatchObject({ state: 'blocked' });
	await chmod(index, 0o644);
	expect((await deck()).status).toBe(200);

	const lines = warn.mock.calls.map(([line]) => String(line));
	expect(lines).toEqual([
		expect.stringMatching(/^\[content-landing\] failed: deck · git ls-files exit 128 · \d+ms$/),
		expect.stringMatching(/^\[content-landing\] failed: review · git ls-files exit 128 · \d+ms$/)
	]);
});

it('Git 실패는 앞에 온 설정을 건너뛴 하위 명령과 종료 값이나 신호만 남긴다', async () => {
	const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
	onTestFinished(() => { vi.restoreAllMocks(); });
	const failed = async (...args: string[]) => gitText(process.cwd(), args).then(
		() => { throw new Error('실패할 명령이 통과했습니다.'); }, (error: Error) => error
	);
	const log = (cause: unknown) => withFailureLog('library', async () => { throw cause; }).catch(() => undefined);
	await log(await failed('-c', 'alias.secret=status', '--no-literal-pathspecs', 'cat-file', '-t', 'private-name'));
	await log(Object.assign(await failed('rev-parse', '--verify', 'private-name'), { code: null, signal: 'SIGTERM' }));
	expect(warn.mock.calls.map(([line]) => String(line))).toEqual([
		expect.stringMatching(/^\[content-landing\] failed: library · git cat-file exit 128 · \d+ms$/),
		expect.stringMatching(/^\[content-landing\] failed: library · git rev-parse SIGTERM · \d+ms$/)
	]);
});
