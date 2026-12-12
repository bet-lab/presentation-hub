import { defineConfig, devices } from '@playwright/test';
import { e2eCacheDir, sharedServerEnv } from './tests/helpers/e2e-server.ts';
import { freePort } from './tests/helpers/hub.ts';

// 설정은 실행기와 작업자가 따로 읽는다. 처음 읽을 때 정한 포트와 캐시를 환경 변수로 넘겨 모두 같은 값을 쓴다.
// 세대 id 는 커밋하지 않은 플레이어 변경을 담지 않으므로, 실행마다 빈 캐시에서 세대를 새로 만든다.
process.env.PH_E2E_PORT ??= String(await freePort());
process.env.PH_E2E_CACHE = e2eCacheDir(process.env.PH_E2E_CACHE);
const PORT = process.env.PH_E2E_PORT;

export default defineConfig({
	testDir: 'tests/e2e',
	globalTeardown: './tests/helpers/e2e-teardown.ts',
	// 장면 감시 시험은 저마다 허브를 띄우고 파일을 고친다. 한 번에 하나씩 돈다
	workers: 1,
	use: { baseURL: `http://127.0.0.1:${PORT}`, deviceScaleFactor: 1, trace: 'retain-on-failure' },
	// 운영과 같은 빌드 산출물을 node 로 띄운다. 먼저 pnpm build 가 있어야 한다.
	// 환경은 서버가 읽는 값을 모두 적는다. 셸의 PRESENTATION_CONTENT·HUB_CACHE_DIR 는 쓰지 않는다
	webServer: {
		command: 'pnpm start',
		url: `http://127.0.0.1:${PORT}`,
		env: sharedServerEnv({ port: PORT, cacheDir: process.env.PH_E2E_CACHE }),
		reuseExistingServer: false
	},
	projects: [
		{ name: 'chrome', use: { ...devices['Desktop Chrome'], channel: 'chrome', deviceScaleFactor: 1 } },
		{ name: 'webkit', use: { ...devices['Desktop Safari'], deviceScaleFactor: 1 } }
	]
});
