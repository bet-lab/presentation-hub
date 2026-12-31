/** 독립된 공개 예제 Git과 빌드한 허브를 사용해 탭 밖에서도 저장 결과를 검증한다. */
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { devNull } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, test as base } from '@playwright/test';
import { webkit } from 'playwright';
import type { DeckJson } from '../../src/slices/deck-editing/index.ts';
import { HUB, tempDir } from './build.ts';
import { cleanAll } from './clean-all.ts';
import { gitIn } from './content-repo.ts';
import { startHub, type Hub } from './hub.ts';

const file = 'decks/demo/deck.json';
const example = join(HUB, 'examples/content');
const browsers = process.env.PLAYWRIGHT_BROWSERS_PATH ?? dirname(dirname(webkit.executablePath()));

/** 처음부터 두 칸 들여쓰기와 마지막 개행을 맞춰 되돌린 파일도 바이트로 비교한다. */
export const source = (deck: DeckJson) => JSON.stringify(deck, null, 2) + '\n';
/** 서버가 전달한 태그와 독립적으로 파일 원문에서 저장 조건을 계산한다. */
export const tag = (deck: DeckJson) => '"' + createHash('sha256').update(source(deck)).digest('hex') + '"';

export type Site = {
	url: string;
	root: string;
	original: DeckJson;
	check(deck: DeckJson, ...operations: string[]): Promise<void>;
};

/** 사용자 홈·훅을 물려받지 않는다. 내용 의존성은 각 허브가 빈 폴더에 직접 설치한다. */
export const test = base.extend<{ site: Site; bake: boolean }>({
	bake: [false, { option: true }],
	site: async ({ browserName, bake }, use, info) => {
		const { dir, cleanup } = await tempDir('ph-editor-save-');
		const env = { HOME: process.env.HOME, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME, ORIGIN: process.env.ORIGIN };
		let hub: Hub | undefined;
		try {
			process.env.HOME = process.env.XDG_CONFIG_HOME = dir;
			delete process.env.ORIGIN;
			const root = join(dir, 'live');
			await mkdir(join(root, 'decks/demo'), { recursive: true });
			for (const name of ['package.json', 'pnpm-lock.yaml', 'media']) {
				await cp(join(example, name), join(root, name), { recursive: true });
			}
			const original: DeckJson = JSON.parse(await readFile(join(example, file), 'utf8'));
			await writeFile(join(root, file), source(original));
			await writeFile(join(root, '.gitignore'), 'node_modules/\n.hub/\n.agents/skills/\n.claude/skills/\n');
			const git = gitIn(root);
			await git('init', '-q', '--template=', '-b', 'main');
			await git('add', '-A');
			await git('commit', '-qm', '공개 예제 덱');
			const initial = (await git('rev-parse', 'HEAD')).trim();
			hub = await startHub({ content: root, env: {
				HUB_TEST_SKIP_BAKE: bake ? '' : '1', GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: '1', PLAYWRIGHT_BROWSERS_PATH: browsers,
				HUB_CAPTURE_ENGINE: browserName, pnpm_config_offline: 'true'
			} });
			await use({
				url: hub.url, root, original,
				async check(deck, ...operations) {
					const range = initial + '..HEAD';
					expect((await git('rev-list', '--count', range)).trim()).toBe(String(operations.length));
					expect(await git('log', '--reverse', '--format=%s', range)).toBe(
						operations.map((op) => '덱 demo 저장 (' + op + ')\n').join('')
					);
					expect(await git('show', 'HEAD:' + file)).toBe(source(deck));
					expect(await readFile(join(root, file), 'utf8')).toBe(source(deck));
					expect(await git('status', '--porcelain')).toBe('');
				}
			});
		} finally {
			for (const [key, value] of Object.entries(env)) {
				if (value === undefined) delete process.env[key];
				else process.env[key] = value;
			}
			const server = hub;
			await cleanAll([
				...(server ? [server.close, () => info.attach('editor-hub', { body: server.output(), contentType: 'text/plain' })] : []),
				cleanup
			]);
		}
	}
});
