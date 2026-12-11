import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';
import { resolveContentPaths, sceneRoots } from './vite/content.ts';
import { fsBoundary, realpathGuard } from './vite/fs-boundary.ts';
import { HUB_ROOT } from './vite/paths.ts';
import { scenesPlugin } from './vite/scenes/plugin.ts';

// 내용 리포의 경로. 값이 없으면 examples/content 를 쓴다(7.2절).
const content = resolveContentPaths(process.env.PRESENTATION_CONTENT, HUB_ROOT);

export default defineConfig({
	plugins: [
		scenesPlugin({ roots: sceneRoots(HUB_ROOT, content), hubRoot: HUB_ROOT }),
		realpathGuard(HUB_ROOT),
		sveltekit({
			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},

			adapter: adapter()
		})
	],
	server: {
		fs: fsBoundary(HUB_ROOT, content),
		// 장면의 오류는 그 장면의 칸에 보인다. Vite 의 오류 덮개는 페이지 전체를 가리고, 덮개가 떠 있는 채로
		// 첫 HMR 갱신이 오면 페이지를 통째로 다시 불러온다. 바깥 장면 하나가 깨져도 허브가 새로 뜨지 않게 끈다.
		hmr: { overlay: false }
	}
});
