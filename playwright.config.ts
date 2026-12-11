import { defineConfig, devices } from '@playwright/test';

// webServer 는 두지 않는다. 시험이 startHub() 로 허브를 직접 띄운다.
export default defineConfig({
	testDir: 'tests/e2e',
	// 오프라인 시험(offline.spec.ts)이 여는 탐침을 리포 밖에 굽는다. 경로는 PROBE_BAKE_MANIFEST 로 넘긴다.
	globalSetup: './tests/e2e/global-setup.ts',
	// 허브를 띄울 때 다른 작업자의 허브가 뜨기를 기다릴 수 있다(tests/helpers/hub.ts 의 잠금, 최대 30 초).
	timeout: 60_000,
	// 실제 내용 체크아웃(HUB_TEST_CONTENT)을 쓸 때는 잠금이 하나라 작업자 하나로 돈다.
	workers: process.env.HUB_TEST_CONTENT ? 1 : undefined,
	use: { deviceScaleFactor: 1, trace: 'retain-on-failure' },
	projects: [
		{ name: 'chrome', use: { ...devices['Desktop Chrome'], channel: 'chrome', deviceScaleFactor: 1 } },
		{ name: 'webkit', use: { ...devices['Desktop Safari'], deviceScaleFactor: 1 } }
	]
});
