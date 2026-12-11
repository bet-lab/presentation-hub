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
					testTimeout: 120_000,
					fileParallelism: false
				}
			}
		]
	}
});
