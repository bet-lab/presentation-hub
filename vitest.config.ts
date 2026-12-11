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
			}
		]
	}
});
