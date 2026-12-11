import { defineConfig, devices } from '@playwright/test';

// webServer 는 두지 않는다. 시험이 startHub() 로 허브를 직접 띄운다.
export default defineConfig({
	testDir: 'tests/e2e',
	// 실제 내용 체크아웃(HUB_TEST_CONTENT)을 쓸 때는 잠금이 하나라 작업자 하나로 돈다.
	workers: process.env.HUB_TEST_CONTENT ? 1 : undefined,
	use: { deviceScaleFactor: 1, trace: 'retain-on-failure' },
	projects: [
		{ name: 'chrome', use: { ...devices['Desktop Chrome'], channel: 'chrome', deviceScaleFactor: 1 } },
		{ name: 'webkit', use: { ...devices['Desktop Safari'], deviceScaleFactor: 1 } }
	]
});
