import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { buildFrom } from './src/slices/hub-shell/hub-build.server.ts';

// svelte.config.js 는 두지 않는다. 어댑터와 별칭은 여기서 준다.
// $hub-ui 는 허브 화면의 공용 부품과 토큰(ADR-0017). svelte-kit sync 가 tsconfig 에도 싣는다.
// Tailwind 는 허브 화면에만 건다. 플레이어·빌더 묶음(vite.builder.config.ts)에는 넣지 않는다.
// 도는 허브와 열린 탭이 제 판을 알도록 빌드한 커밋을 서버와 화면 양쪽에 넣는다.
export default defineConfig({
	define: { __HUB_BUILD__: JSON.stringify(buildFrom(fileURLToPath(new URL('.', import.meta.url)))) },
	plugins: [tailwindcss(), sveltekit({ adapter: adapter(), alias: { '$hub-ui': 'src/hub-ui' } })]
});
