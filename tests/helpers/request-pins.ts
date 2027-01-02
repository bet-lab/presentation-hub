/** 요청 핀을 쓰고 굽는 제품 프로세스가 하나의 임시 Git과 홈만 보도록 묶는다. */
import { execFile } from 'node:child_process';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { devNull } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { test as base } from '@playwright/test';
import { webkit } from 'playwright';
import { HUB, tempDir } from './build.ts';
import { cleanAll } from './clean-all.ts';
import { deckJson, putDeck } from './decks.ts';
import { startHub, type Hub } from './hub.ts';

const exec = promisify(execFile);

/** 편집기에는 보이고 내보내기에서는 사라져야 하는 요청과 답이다. */
export const outputPin = {
	id: '83581f51-61ad-4ac4-b882-201a8342c816', at: '2026-12-22T01:00:00.000Z',
	status: 'done', target: { segment: 'cover', region: { x: 83.5, y: 142, w: 630, h: 87.5 } },
	text: '첫 장의 연도를 확인해 주세요.', reply: '표지의 연도를 확인했습니다.'
};

type PinSite = {
	url: string;
	root: string;
	git(...args: string[]): Promise<string>;
	file(path: string): Promise<string>;
	/** 그 폴더에서 hub 명령을 이 허브로 보내고 적힌 글을 돌려준다 */
	cli(cwd: string, ...args: string[]): Promise<string>;
	reply(deck: string, id: string, text: string): Promise<void>;
	bake(deck: string): Promise<URL>;
};

/**
 * 공개 예제에는 16:9만 있어 같은 임시 리포에 기본 자유 배치 장면의 16:10 덱을 함께 둔다.
 * 시험에만 쓰는 장면과 덱은 own.fill이 내용 뿌리에 더한다.
 */
export const test = base.extend<{ pins: PinSite; own: { fill(root: string): Promise<void> } }>({
	own: [{ fill: async () => {} }, { option: true }],
	pins: async ({ browserName, own }, use, info) => {
		const { dir: home, cleanup } = await tempDir('ph-request-pins-');
		const root = join(home, 'content');
		const isolated = {
			HOME: home, XDG_CONFIG_HOME: join(home, 'config'), GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: '1',
			PLAYWRIGHT_BROWSERS_PATH: dirname(dirname(webkit.executablePath())),
			HUB_CAPTURE_ENGINE: browserName, pnpm_config_offline: 'true'
		};
		const env = {
			...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(GIT_|HUB_|PRESENTATION_CONTENT$)/.test(key))),
			...isolated, HUB_CACHE_DIR: join(home, 'bake-cache')
		};
		const git = async (...args: string[]) => (await exec('git', args, { cwd: root, env })).stdout.trim();
		let hub: Hub | undefined;
		try {
			await mkdir(root);
			for (const name of ['decks', 'scenes', 'media', 'package.json', 'pnpm-lock.yaml']) {
				await cp(join(HUB, 'examples/content', name), join(root, name), { recursive: true });
			}
			const requests = join(root, 'decks/pages/requests');
			await mkdir(requests, { recursive: true });
			await writeFile(join(requests, outputPin.id + '.json'), JSON.stringify(outputPin));
			await putDeck(root, 'tall', deckJson({
				id: 'tall', title: '무늬의 경계', canvas: { w: 1280, h: 800 },
				segments: [{
					id: 'shape', scene: 'free-layout', sceneVersion: 3, seed: 1, beats: [],
					props: { boxes: [{
						kind: 'shape', shape: 'rect', x: 80, y: 80, width: 240, height: 200, rotation: 0,
						group: 0, appear: 0, fill: '--color-accent', stroke: '--color-accent'
					}] }
				}]
			}));
			await own.fill(root);
			await writeFile(join(root, '.gitignore'), 'node_modules/\n');
			await git('init', '--quiet', '--template=', '-b', 'main');
			await git('add', '--all');
			await git('-c', 'user.name=hub-test', '-c', 'user.email=hub-test@example.invalid', 'commit', '-qm', '예제');
			hub = await startHub({ content: root, env: isolated });
			const { url } = hub;
			const cli = async (cwd: string, ...args: string[]) => {
				const { stdout, stderr } = await exec(process.execPath, [join(HUB, 'build/hub.js'), '--server', url, ...args], { cwd, env });
				await info.attach(args.slice(0, 2).join(' '), { body: stdout + stderr, contentType: 'text/plain' });
				return stdout;
			};
			await use({
				url, root, git, file: (path) => readFile(join(root, path), 'utf8'), cli,
				reply: async (deck, id, text) => {
					const { revision } = JSON.parse(await cli(root, 'request', 'show', id, '--deck', deck, '--json'));
					await cli(root, 'request', 'reply', deck, id, '--revision', revision, '--reply', text);
				},
				async bake(deck) {
					const out = join(home, deck + '.html');
					const args = [join(HUB, 'build/bake.js'), deck, '--content', root, '--mode', 'inline', '--out', out];
					await exec(process.execPath, args, { cwd: HUB, env });
					return pathToFileURL(out);
				}
			});
		} finally {
			await cleanAll([
				async () => { await hub?.close(); },
				() => info.attach('hub', { body: hub?.output() ?? '', contentType: 'text/plain' }),
				cleanup
			]);
		}
	}
});
