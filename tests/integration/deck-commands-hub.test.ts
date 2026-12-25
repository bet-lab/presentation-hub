/** 빌드한 허브와 명령을 함께 돌린다. 실제 장면 선언으로 고친 덱을 자동 저장이 온전한 판으로 커밋하는지 본다. */
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { tempDir } from '../helpers/build.ts';
import { cleanAll } from '../helpers/clean-all.ts';
import { contentRepo, gitIn } from '../helpers/content-repo.ts';
import { runHub } from '../helpers/deck-commands.ts';
import { startHub } from '../helpers/hub.ts';

/** 실험 하나를 연 허브. 자동 저장은 마지막 편집에서 delay 밀리초 뒤다 */
async function start(delay: string) {
	const home = await tempDir('ph-deck-commands-home-');
	const close = [home.cleanup];
	onTestFinished(async () => {
		vi.unstubAllEnvs();
		await cleanAll(close.toReversed());
	});
	// 기기의 Git 설정에 훅 폴더가 있으면 허브가 실험에 쓰지 않는다.
	vi.stubEnv('HOME', home.dir);
	vi.stubEnv('XDG_CONFIG_HOME', home.dir);
	const repo = await contentRepo();
	close.push(repo.cleanup);
	const hub = await startHub({ content: repo.root, env: { HUB_AUTOSAVE_MS: delay } });
	close.push(hub.close);
	const command = async (cwd: string, ...args: string[]) => {
		const { code, stdout, stderr } = await runHub(args, cwd, hub.url);
		expect({ code, stderr }, args.join(' ') + hub.output()).toEqual({ code: 0, stderr: '' });
		return stdout;
	};
	const root = /^작업 사본 (.+)$/m.exec(await command(repo.root, 'try', 'paper'))?.[1] ?? '';
	const git = gitIn(root);
	const file = join(root, 'decks/demo/deck.json');
	const original = await readFile(file, 'utf8');
	const saved = () => git('show', 'HEAD:decks/demo/deck.json');
	return { repo, command, root, git, file, original, saved };
}

it('자동 저장이 돌지 않는 허브에서도 버전 명령을 잇달아 마친다', async () => {
	const { command, root, file, original, saved } = await start('2147483647');
	const take = (...args: string[]) => command(root, 'deck', 'take', ...args);
	const rows: { id: string; part?: string }[] = JSON.parse(original).segments;
	const [one = '', two = ''] = rows.flatMap(({ id, part }) => part === undefined ? [id] : []);
	await take('keep', 'demo', one, two, '--name', '시안');
	await take('pair', 'demo', one, '시안', two, '시안');
	await take('use', 'demo', one, '버전 1');
	expect(await take('ls', 'demo')).toContain('시안');
	// 명령이 저장을 기다리지 않았으므로 커밋은 아직 처음 그대로다
	expect(await saved()).toBe(original);
	expect(await readFile(file, 'utf8')).not.toBe(original);
}, 300_000);

it('실험의 구간 명령을 자동 저장이 커밋하고, 이력에서 고른 판과 라이브에서 지운 덱을 되살린다', async () => {
	const { repo, command, root, git, file, original, saved } = await start('300');

	const [, id = ''] = /새 id (.+)$/m.exec(await command(root, 'deck', 'segment', 'dup', 'demo', 'rule-30')) ?? [];
	expect(id).toMatch(/^[0-9a-f-]{36}$/);
	const edited = await readFile(file, 'utf8');
	await vi.waitFor(async () => expect(await saved()).toBe(edited), { timeout: 60_000, interval: 200 });
	const history = await command(root, 'deck', 'history', 'demo');
	expect(history).toMatch(new RegExp(`^[0-9a-f]{12} · [-0-9 :]{16} · 파일 저장 · 더함 4번 「.+」 \\(${id}\\)\n`));
	const first = history.trimEnd().split('\n').at(-1)?.slice(0, 12) ?? '';
	await command(root, 'deck', 'restore', 'demo', first);
	expect(await readFile(file, 'utf8')).toBe(original);
	await command(root, 'save');
	expect(await saved()).toBe(original);

	// 다른 실험에서 지워 라이브에 반영한 덱을 되살린다.
	await rm(join(root, 'decks/pages'), { recursive: true });
	await command(root, 'land');
	const deleted = await command(repo.root, 'deck', 'history');
	expect(deleted).toMatch(/^[0-9a-f]{12} · [-0-9 :]{16} · pages · 구간 9개\n$/);
	expect(await command(root, 'deck', 'restore', 'pages', deleted.slice(0, 12))).toContain('되살림 · 파일 1개');
	await command(root, 'save');
	expect(await git('show', 'HEAD:decks/pages/deck.json')).toBe(await repo.git('show', 'HEAD~:decks/pages/deck.json'));
}, 300_000);
