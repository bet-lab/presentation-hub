/** 기기 둘, 처음부터 비어 있는 매체 저장소와 이 시험만의 로컬 Git 원격. 운영값을 물려받지 않는다. */
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { onTestFinished, vi } from 'vitest';
import { HUB, tempDir } from './build.ts';
import { cleanAll } from './clean-all.ts';
import { gitIn } from './content-repo.ts';

/** 최초 main만 맞춘 뒤에는 양쪽이 각자 커밋·추적 ref·기기 매체를 가진다. */
export async function syncRepos() {
	const { dir, cleanup } = await tempDir('ph-sync-service-');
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
	const store = join(dir, 'store');
	const remote = join(dir, 'local.git');
	const first = join(dir, 'first');
	const second = join(dir, 'second');
	await mkdir(store);
	const git = gitIn(dir);
	await git('init', '--bare', '-b', 'main', remote);
	await git('init', '-b', 'main', first);
	const a = gitIn(first);
	for (const name of ['package.json', 'pnpm-lock.yaml']) await copyFile(join(HUB, 'examples/content', name), join(first, name));
	await writeFile(join(first, '.gitignore'), 'node_modules/\n.hub/\n.agents/skills/presentation-hub-*\n.claude/skills/presentation-hub-*\n');
	await writeFile(join(first, 'article.txt'), 'base\n');
	// 실제 내용 리포지토리의 뼈대에는 빈 폴더를 지키는 파일과 아직 흡수하지 않은 자료가 함께 있다.
	for (const [path, text] of [
		['library/items/.gitkeep', ''], ['media/meta/.gitkeep', ''], ['library/inbox/README.md', '흡수하기 전의 자료\n']
	]) {
		await mkdir(dirname(join(first, path)), { recursive: true });
		await writeFile(join(first, path), text);
	}
	await a('add', '-A');
	await a('commit', '-qm', '첫 내용');
	const base = (await a('rev-parse', 'HEAD')).trim();
	await a('remote', 'add', 'origin', remote);
	await a('push', '-q', 'origin', 'main');
	await git('clone', '--quiet', '--no-local', remote, second);
	return { dir, store, remote, first, second, a, b: gitIn(second), bare: gitIn(remote), base, close };
}
