import { chmod, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import { bakeCode } from './src/slices/stage-build/bake-code.server.ts';

// 내용 폴더의 .hub/ 링크로 node 를 앞에 붙이지 않고 바로 돌리는 파일. 첫 줄로 node 를 찾고 실행 권한을 가진다
const EXECUTABLES = ['content-check.js', 'media-add.js', 'pdf.js', 'bake.js', 'hub.js'];
const SHEBANG = '#!/usr/bin/env node';

/** 쓰고 난 뒤 실행 파일의 첫 줄을 확인하고 권한(0755)을 준다. 첫 줄이 다르면 빌드가 실패한다 */
const executables = (): Plugin => ({
	name: 'presentation-hub:executables',
	async writeBundle(options) {
		for (const name of EXECUTABLES) {
			const file = join(options.dir ?? 'build', name);
			const [first] = (await readFile(file, 'utf8')).split('\n', 1);
			if (first !== SHEBANG) this.error(`${name} 의 첫 줄이 ${SHEBANG} 가 아니다: ${first}`);
			await chmod(file, 0o755);
		}
	}
});

// 빌더와 CLI 는 SvelteKit 앱과 따로 도는 Node 프로세스다. 진입점을 SSR 로 묶어 build/ 에 낸다.
// builder.js 는 허브 서버가 띄우는 빌더, check-scenes.js 는 pnpm check:scenes, content-check.js 는 내용 폴더의 .hub/check,
// content-link.js 는 pnpm content:link, media-add.js 는 내용 폴더의 .hub/media-add 와 pnpm media:add,
// media-remote.js 는 pnpm media:remote, pdf.js 는 내용 폴더의
// .hub/pdf 와 pnpm pdf, bake.js 는 .hub/bake 와 pnpm bake 다. auto-bake.js 는 허브가 띄우는 자동 굽기 자식이다. compare-scenes.js 는
// 허브가 실험을 라이브에 합칠 때 두 커밋의 장면 코드를 견주려고 띄우는 자식이다. hub.js 는 package.json 의 hub 명령이다.
export default defineConfig({
	define: { __PH_BAKE_CODE__: JSON.stringify(await bakeCode(fileURLToPath(new URL('.', import.meta.url)))) },
	build: {
		ssr: true,
		outDir: 'build',
		// adapter-node 가 먼저 build/ 를 비우고 쓴다. 이 빌드는 같은 폴더에 더하기만 한다.
		emptyOutDir: false,
		rollupOptions: {
			input: {
				builder: 'src/apps/builder/main.ts',
				'compare-scenes': 'src/apps/builder/compare-scenes.ts',
				hub: 'src/apps/cli/hub.ts',
				ref: 'src/apps/cli/ref.ts',
				'auto-bake': 'src/apps/cli/auto-bake.ts',
				'check-scenes': 'src/apps/cli/check-scenes.ts',
				'content-check': 'src/apps/cli/content-check.ts',
				'content-link': 'src/apps/cli/content-link.ts',
				'media-add': 'src/apps/cli/media-add.ts',
				'media-remote': 'src/apps/cli/media-remote.ts',
				pdf: 'src/apps/cli/pdf.ts',
				bake: 'src/apps/cli/bake.ts'
			},
			// 진입점끼리 함께 쓰는 코드는 chunks/ 에 둔다. adapter-node 의 파일과 이름이 겹치지 않는다
			output: { entryFileNames: '[name].js', chunkFileNames: 'chunks/[name]-[hash].js' }
		}
	},
	// 의존성은 묶지 않고 node_modules 에서 읽는다
	ssr: { external: true },
	plugins: [executables()]
});
