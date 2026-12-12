import { defineConfig, devices } from '@playwright/test';

const PORT = 4173;

export default defineConfig({
	testDir: 'tests/e2e',
	use: { baseURL: `http://127.0.0.1:${PORT}`, deviceScaleFactor: 1, trace: 'retain-on-failure' },
	// 운영과 같은 빌드 산출물을 node 로 띄운다. 먼저 pnpm build 가 있어야 한다.
	webServer: {
		command: 'pnpm start',
		url: `http://127.0.0.1:${PORT}`,
		env: { HOST: '127.0.0.1', PORT: String(PORT) },
		reuseExistingServer: !process.env.CI
	},
	projects: [
		{ name: 'chrome', use: { ...devices['Desktop Chrome'], channel: 'chrome', deviceScaleFactor: 1 } },
		{ name: 'webkit', use: { ...devices['Desktop Safari'], deviceScaleFactor: 1 } }
	]
});
