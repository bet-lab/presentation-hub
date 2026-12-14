import { defineConfig } from 'vite';

// 빌더는 SvelteKit 앱과 따로 도는 Node 프로세스다. 진입점 하나를 SSR 로 묶어 build/builder.js 에 낸다.
export default defineConfig({
	build: {
		ssr: 'src/apps/builder/main.ts',
		outDir: 'build',
		// adapter-node 가 먼저 build/ 를 비우고 쓴다. 이 빌드는 같은 폴더에 더하기만 한다.
		emptyOutDir: false,
		rollupOptions: { output: { entryFileNames: 'builder.js' } }
	},
	// 의존성은 묶지 않고 node_modules 에서 읽는다
	ssr: { external: true }
});
