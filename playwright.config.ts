import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig, devices } from '@playwright/test';
import { freePort } from './tests/helpers/hub.ts';

// 설정은 실행기와 작업자가 따로 읽는다. 처음 읽을 때 정한 포트와 캐시를 환경 변수로 넘겨 모두 같은 값을 쓴다.
// 세대 id 는 커밋하지 않은 플레이어 변경을 담지 않으므로, 실행마다 빈 캐시에서 세대를 새로 만든다.
process.env.PH_E2E_PORT ??= String(await freePort());
process.env.PH_E2E_CACHE ??= mkdtempSync(join(tmpdir(), 'ph-e2e-cache-'));
const PORT = process.env.PH_E2E_PORT;

export default defineConfig({
	testDir: 'tests/e2e',
	globalTeardown: './tests/helpers/e2e-teardown.ts',
	// 장면 감시 시험은 저마다 허브를 띄우고 파일을 고친다. 한 번에 하나씩 돈다
	workers: 1,
	use: { baseURL: `http://127.0.0.1:${PORT}`, deviceScaleFactor: 1, trace: 'retain-on-failure' },
	// 운영과 같은 빌드 산출물을 node 로 띄운다. 먼저 pnpm build 가 있어야 한다.
	webServer: {
		command: 'pnpm start',
		url: `http://127.0.0.1:${PORT}`,
		env: {
			HOST: '127.0.0.1',
			PORT,
			HUB_CACHE_DIR: process.env.PH_E2E_CACHE,
			// 열린 알림 연결이 있어도 1초 뒤에는 끝낸다
			SHUTDOWN_TIMEOUT: '1'
		},
		reuseExistingServer: false
	},
	projects: [
		{ name: 'chrome', use: { ...devices['Desktop Chrome'], channel: 'chrome', deviceScaleFactor: 1 } },
		{ name: 'webkit', use: { ...devices['Desktop Safari'], deviceScaleFactor: 1 } }
	]
});
