import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { scanScenes } from '../../src/slices/scene-catalog/index.server.ts';
import { buildGeneration, type BuildJson } from '../../src/slices/stage-build/index.server.ts';
import { fakeHub, quietLog, tempDir } from './build.ts';
import { gitIn } from './content-repo.ts';
import { HUB_THEME_CONTRACT, themeCss } from './theme.ts';

// 커밋에 묶은 장면의 시험이 함께 쓰는 작은 내용 리포. 의존성이 없고 장면도 시험이 넣은 것뿐이라 빨리 지어진다.

/** 장면의 선언 */
export const sceneTs = (id: string, extra = ''): string => `import { defineScene, text } from '@presentation-hub/scene-kit';
${extra}
export default defineScene({ id: '${id}', version: 1, name: '${id}', kind: 'slide', props: { title: text({ label: '제목' }) } });
`;

/** 글 하나를 그리는 장면. script 는 스크립트 안에 더하는 글, style 은 스타일이다 */
export const sceneSvelte = (label: string, script = '', style = 'h2 { margin: 0; font-size: 56px; }'): string => `<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';
	${script}
	let { props }: SceneInput = $props();
</script>

<h2 class="label">${label} {String(props.title ?? '')}</h2>

<style>
	${style}
</style>
`;

export type PinnedRepo = Awaited<ReturnType<typeof pinnedRepo>>;

const LOCKFILE = `lockfileVersion: '9.0'

settings:
  autoInstallPeers: true
  excludeLinksFromLockfile: false

importers:

  .: {}
`;

/** 장면이 없는 허브와 빈 내용 리포, 세대 캐시. 다 쓰면 cleanup 을 부른다 */
export async function pinnedRepo() {
	const hub = await fakeHub({ default: themeCss('default') });
	const tmp = await tempDir('ph-pinned-');
	const root = join(tmp.dir, 'content');
	const git = gitIn(root);
	const cleanup = async (): Promise<void> => {
		await hub.cleanup();
		await tmp.cleanup();
	};
	/** 파일을 쓴다. 값이 null 이면 지운다 */
	const put = async (files: Record<string, string | null>): Promise<void> => {
		for (const [path, text] of Object.entries(files)) {
			const full = join(root, path);
			if (text === null) await rm(full, { recursive: true });
			else {
				await mkdir(dirname(full), { recursive: true });
				await writeFile(full, text);
			}
		}
	};
	/** 파일을 쓰고 커밋한다. 만든 커밋의 이름을 돌려준다 */
	const commit = async (files: Record<string, string | null> = {}): Promise<string> => {
		await put(files);
		await git('add', '--all');
		await git('commit', '--quiet', '--allow-empty', '-m', '내용');
		return (await git('rev-parse', 'HEAD')).trim();
	};
	try {
		await rm(join(hub.root, 'src/scenes'), { recursive: true });
		await mkdir(join(hub.root, 'src/scenes'));
		await put({
			'package.json': `${JSON.stringify({ name: 'pinned-test-content', private: true, type: 'module' })}\n`,
			'pnpm-lock.yaml': LOCKFILE,
			'.gitignore': 'node_modules/\n'
		});
		await git('init', '--quiet', '-b', 'main');
	} catch (error) {
		await cleanup();
		throw error;
	}
	const request = { hubRoot: hub.root, contentRoot: root, cacheDir: join(tmp.dir, 'cache') };
	return {
		root, git, put, commit, request, cleanup,
		dir: tmp.dir,
		build: (extra: Partial<Parameters<typeof buildGeneration>[0]> = {}): Promise<BuildJson> =>
			buildGeneration({ ...request, ...extra }, scanScenes, HUB_THEME_CONTRACT, quietLog)
	};
}

/** 구간 하나. look 은 장면과 그 밖에 구간이 적는 것이다 */
export const segment = (id: string, look: { scene: string; [key: string]: unknown }) =>
	({ id, sceneVersion: 1, seed: 0, props: { title: id }, beats: [], ...look });

/** 쓰는 버전과 남겨 둔 버전 하나씩을 가진 구간 */
export const withTake = (id: string, scene: string, take: { scene: string; at?: string; [key: string]: unknown }) => segment(id, {
	scene,
	takes: [
		{ id: 'old', name: '앞 버전', sceneVersion: 1, seed: 0, props: { title: id }, beats: [], ...take },
		{ id: 'now', name: '지금 버전', use: true }
	]
});

/** 성공한 세대 */
export function built(reply: BuildJson) {
	if (!reply.ok) throw new Error(JSON.stringify(reply.errors));
	return reply;
}
