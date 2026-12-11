import { defineConfig } from 'vitest/config';

// 빈 프로젝트는 실패로 둔다. passWithNoTests 를 켜지 않는다.
export default defineConfig({
	test: {
		projects: [
			{
				test: {
					name: 'unit',
					environment: 'node',
					include: ['tests/unit/**/*.test.ts']
				}
			},
			{
				test: {
					name: 'integration',
					environment: 'node',
					include: ['tests/integration/**/*.test.ts'],
					setupFiles: ['tests/helpers/integration-setup.ts'],
					testTimeout: 120_000,
					// 허브는 beforeAll 에서 띄운다. 다른 프로세스의 허브가 뜨기를 기다릴 수 있다(tests/helpers/hub.ts 의 잠금).
					hookTimeout: 120_000,
					fileParallelism: false
				}
			},
			{
				// 실제 Safari(safaridriver). `pnpm test:safari` 로만 돈다. Safari 는 자동화 세션을 하나만 열므로 차례로 돈다.
				test: {
					name: 'safari',
					environment: 'node',
					include: ['tests/safari/**/*.test.ts'],
					testTimeout: 300_000,
					// beforeAll 이 탐침을 굽는다
					hookTimeout: 300_000,
					fileParallelism: false,
					tags: [{ name: 'observe', description: 'inline 에서 고르지 않은 영상 꼴. 결과를 보기만 한다' }]
				}
			}
		]
	}
});
