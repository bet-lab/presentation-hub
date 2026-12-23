import { fileURLToPath } from 'node:url';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { configDefaults, defineConfig } from 'vitest/config';

// 슬라이스 공개 면을 불러오면 함께 읽히는 화면은 같은 별칭으로 푼다.
// SvelteKit의 $app 모듈은 시험에서 실제로 쓰면 실패하는 대역으로 잇는다.
const screenAliases = {
	'$app/navigation': fileURLToPath(new URL('./tests/helpers/app-navigation.ts', import.meta.url)),
	'$app/paths': fileURLToPath(new URL('./tests/helpers/app-paths.ts', import.meta.url)),
	'$app/state': fileURLToPath(new URL('./tests/helpers/app-state.ts', import.meta.url)),
	'$hub-ui': fileURLToPath(new URL('./src/hub-ui', import.meta.url))
};

// 빈 프로젝트는 실패로 둔다. passWithNoTests 를 켜지 않는다.
export default defineConfig({
	test: {
		projects: [
			{
				// 컴포넌트를 jsdom 에서 mount 한다. 플러그인이 없으면 .svelte 를 읽지 못하고,
				// browser 조건이 없으면 Svelte 의 서버용 mount 가 풀려 던진다.
				// 이 리포는 svelte.config.js 를 두지 않으므로 찾지 않게 한다.
				// SvelteKit 의 $app/state 는 앱 밖에 없으므로, 읽으면 던지는 자리로 잇는다. page 를 읽는 시험은 vi.mock 으로 대역을 건다
				plugins: [svelte({ configFile: false })],
				resolve: {
					conditions: ['browser'],
					alias: screenAliases
				},
				test: {
					name: 'unit',
					environment: 'jsdom',
					include: ['src/**/*.test.ts'],
					// jsdom 의 스타일 계산이 느려, 다른 작업과 CPU 를 나누면 모핑 시험이 기본 5초를 넘는다
					testTimeout: 30_000
				}
			},
			{
				test: {
					name: 'architecture',
					environment: 'node',
					include: ['tests/architecture/**/*.test.ts'],
					// 예시 트리 안의 .test.ts 는 규칙이 읽는 자료이고, 돌릴 시험이 아니다
					exclude: [...configDefaults.exclude, 'tests/architecture/fixtures/**'],
					// 예시마다 타입 검사기를 만들어 느리다
					testTimeout: 60_000
				}
			},
			{
				// 만드는 쪽과 읽는 쪽이 따로 적은 꼴과 표가 같은지 본다. build/ 없이 소스로 돌고, pnpm check 에 든다.
				// 장면 선언(scene.ts)이 scene-kit 의 전체 면을 부르므로 .svelte.ts 를 읽을 플러그인을 건다.
				// 세대를 실제로 빌드하는 시험이 있어 느리다.
				plugins: [svelte({ configFile: false })],
				resolve: {
					alias: screenAliases
				},
				test: {
					name: 'contract',
					environment: 'node',
					include: ['tests/contract/**/*.test.ts'],
					testTimeout: 60_000,
					hookTimeout: 60_000,
					fileParallelism: false
				}
			},
			{
				// 저장 시험은 편집기의 공개 면을 소스에서 읽는다.
				plugins: [svelte({ configFile: false })],
				resolve: { alias: screenAliases },
				// 서버와 빌더를 실제 산출물로 띄우므로 느리다
				test: {
					name: 'integration',
					environment: 'node',
					include: ['tests/integration/**/*.test.ts'],
					testTimeout: 60_000,
					hookTimeout: 60_000,
					fileParallelism: false
				}
			},
			{
				// 실제 내용 워크트리(HUB_TEST_CONTENT). 없으면 건너뛴다. 감시가 파일을 고치므로 차례로 돈다
				test: {
					name: 'real-content',
					environment: 'node',
					include: ['tests/real-content/**/*.test.ts'],
					testTimeout: 300_000,
					hookTimeout: 300_000,
					fileParallelism: false
				}
			},
			{
				// 실제 Safari(safaridriver). `pnpm test:safari` 로만 돈다. 자동화 세션이 하나뿐이라 차례로 돈다.
				test: {
					name: 'safari',
					environment: 'node',
					include: ['tests/safari/**/*.test.ts'],
					// 고르지 않은 inline 꼴의 시험은 관찰 시험이다. 등록하지 않은 꼬리표로 거르면 시험을 모으다가 실패한다
					tags: [{ name: 'observe' }],
					testTimeout: 300_000,
					hookTimeout: 300_000,
					fileParallelism: false
				}
			}
		]
	}
});
