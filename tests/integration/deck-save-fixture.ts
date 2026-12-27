/** 서버 API와 편집 탭 왕복 시험이 함께 여는 일회용 Git 저장소다. */
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { onTestFinished, vi } from 'vitest';
import { inWriteQueue } from '../../src/platform/write-queue.server.ts';
import { createExperimentOwner, prepareWriter } from '../../src/slices/content-landing/index.server.ts';
import type { DeckJson } from '../../src/slices/deck-editing/index.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { HUB, tempDir } from '../helpers/build.ts';
import { cleanAll } from '../helpers/clean-all.ts';
import { gitIn } from '../helpers/content-repo.ts';
import { startHub, type Hub } from '../helpers/hub.ts';

export const path = 'decks/book/deck.json';
export const format = (deck: object) => JSON.stringify(deck, null, 2) + '\n';
export const book: DeckJson = {
	v: 1, id: 'book', title: '책', canvas: { w: 1280, h: 720 }, theme: 'default',
	segments: [{ id: 'a', scene: 'title', sceneVersion: 1, seed: 1, props: { title: '처음' }, beats: [] }]
};
export const original = JSON.stringify(book) + '\r\n';
export const article = { ...book, id: 'article' };
const extra = 'decks/book/notes/appendix.dat';
export const binary = Buffer.from([0, 128, 255, 0]);

export async function fixture() {
	const { dir, cleanup } = await tempDir('ph-deck-save-');
	const close: (() => Promise<void>)[] = [];
	onTestFinished(async () => {
		try {
			await cleanAll([...close.reverse(), cleanup]);
		} finally {
			vi.unstubAllEnvs();
		}
	});
	vi.stubEnv('HOME', dir);
	vi.stubEnv('XDG_CONFIG_HOME', dir);
	const root = join(dir, 'live');
	await mkdir(join(root, 'decks/book/notes'), { recursive: true });
	await mkdir(join(root, 'decks/article'));
	for (const file of ['package.json', 'pnpm-lock.yaml']) await copyFile(join(HUB, 'examples/content', file), join(root, file));
	await writeFile(join(root, '.gitignore'), 'node_modules/\n.hub/\n.agents/skills/\n.claude/skills/\n');
	await writeFile(join(root, path), original);
	await writeFile(join(root, extra), binary, { mode: 0o755 });
	await writeFile(join(root, 'decks/article/deck.json'), format(article));
	const git = gitIn(root);
	await git('init', '-q', '-b', 'main');
	await git('add', '-A');
	await git('commit', '-qm', '책과 글');
	const head = async () => (await git('rev-parse', 'HEAD')).trim();
	const initial = await head();
	const start = async (nodeArgs?: string[], env?: Record<string, string>) => {
		const hub = await startHub({ content: root, nodeArgs, env: { HUB_AUTOSAVE_MS: '120000', pnpm_config_offline: 'true', ...env } });
		close.push(hub.close);
		return hub;
	};
	return { dir, root, git, head, initial, start, close };
}

export async function experiment(root: string, name = 'paper') {
	return inWriteQueue(async () => {
		const live = await prepareWriter({ contentRoot: root, hubRoot: HUB }, { readCheckout });
		if ('message' in live) throw new Error(live.message);
		const owner = createExperimentOwner(HUB, { readCheckout, prepare: async () => true, resolving: async () => false });
		const tree = await owner.take(live, name, 'hub');
		if ('message' in tree) throw new Error(tree.message);
		return tree;
	});
}

/** 연 뒤에 온 알림을 이름별로 센다. */
export async function listen(hub: Hub, route: string) {
	const stream = await fetch(hub.url + route, { signal: AbortSignal.timeout(140_000) });
	const reader = stream.body?.getReader();
	if (!reader || stream.status !== 200) throw new Error('알림을 열 수 없습니다.');
	let received = '';
	void (async () => {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) return;
			received += new TextDecoder().decode(value);
		}
	})().catch(() => undefined);
	return { count: (name: string) => received.split('event: ' + name + '\n').length - 1, close: () => reader.cancel() };
}

/** 서버에서 실제 Git 명령과 파일 교체를 실행한다. 지정한 지점에서 시험 프로세스만 끝낸다. */
export function interrupt(step: 'before' | 'after' | 'partial', branch: 'main' | 'paper') {
	const script = `
		import child from 'node:child_process';
		import fs from 'node:fs';
		import { syncBuiltinESMExports } from 'node:module';
		process.env.HUB_TEST_DIRECT_GIT = '1';
		const stop = () => process.exit(79);
		// promisify(execFile)의 stdout·stderr 반환 규약도 원본을 따라야 한다.
		child.execFile = new Proxy(child.execFile, {
			apply(run, self, call) {
				const [file, args, options, done] = call;
				if (file !== 'git' || !args.includes('update-ref') || !args.includes('refs/heads/${branch}')) {
					return Reflect.apply(run, self, call);
				}
				if ('${step}' === 'before') stop();
				return run(file, args, options, (error, ...result) => {
					if (!error && '${step}' === 'after') stop();
					done(error, ...result);
				});
			}
		});
		// 작업 트리의 파일은 준비한 사본을 빈 이름에 link해 놓는다.
		const link = fs.linkSync;
		fs.linkSync = function (from, to) {
			link(from, to);
			if ('${step}' === 'partial' && to.endsWith('/decks/copy/deck.json')) stop();
		};
		syncBuiltinESMExports();
	`;
	return ['--import', 'data:text/javascript,' + encodeURIComponent(script)];
}
