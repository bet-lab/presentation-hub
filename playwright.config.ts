import { defineConfig, devices } from '@playwright/test';
import { e2eCacheDir, e2eDataDir, sharedServerEnv } from './tests/helpers/e2e-server.ts';
import { freePort } from './tests/helpers/hub.ts';

// 설정은 실행기와 작업자가 따로 읽는다. 처음 읽을 때 정한 포트와 캐시를 환경 변수로 넘겨 모두 같은 값을 쓴다.
// 세대 id 는 커밋하지 않은 플레이어 변경을 담지 않으므로, 실행마다 빈 캐시에서 세대를 새로 만든다.
process.env.PH_E2E_PORT ??= String(await freePort());
process.env.PH_E2E_CACHE = e2eCacheDir(process.env.PH_E2E_CACHE);
process.env.PH_E2E_WEBKIT_PORT ??= String(await freePort());
process.env.PH_E2E_DATA = e2eDataDir(process.env.PH_E2E_DATA);
const DATA = process.env.PH_E2E_DATA;
const CACHE = process.env.PH_E2E_CACHE;
const PORT = process.env.PH_E2E_PORT;
const WEBKIT_PORT = process.env.PH_E2E_WEBKIT_PORT;
const url = (port: string) => `http://127.0.0.1:${port}`;
const server = (port: string, engine: string) => ({
	command: 'pnpm start',
	url: url(port),
	env: sharedServerEnv({ port, engine, cacheDir: CACHE, dataDir: DATA }),
	reuseExistingServer: false
});

// 고르지 않은 엔진의 서버와 감시 빌드는 띄우지 않는다.
const selected = process.argv.flatMap((arg, i) => arg === '--project' ? ['--project=' + process.argv[i + 1]] :
	arg.startsWith('--project=') ? [arg] : []);
const only = selected.length === 1 ? selected[0] : undefined;
// WebKit 은 지원과 검사를 멈췄다(ADR-0039). --project=webkit 으로 고를 때만 등록한다. 작업자의 인자에는 --project 가 없어 환경 변수로 넘긴다.
process.env.PH_E2E_WEBKIT ??= selected.includes('--project=webkit') ? '1' : '';
const webkit = process.env.PH_E2E_WEBKIT === '1';
const servers = [
	...(only === '--project=webkit' ? [] : [server(PORT, 'chromium')]),
	...(webkit ? [server(WEBKIT_PORT, 'webkit')] : [])
];

process.env.PH_E2E_SERVERS = servers.map(({ url }) => url).join(',');

export default defineConfig({
	testDir: 'tests/e2e',
	globalSetup: './tests/helpers/e2e-ready.ts',
	globalTeardown: './tests/helpers/e2e-teardown.ts',
	// 장면 감시 시험은 저마다 허브를 띄우고 파일을 고친다. 한 번에 하나씩 돈다
	workers: 1,
	use: { baseURL: `http://127.0.0.1:${PORT}`, deviceScaleFactor: 1, trace: 'retain-on-failure' },
	// 운영과 같은 빌드 산출물을 node 로 띄운다. 먼저 pnpm build 가 있어야 한다.
	// 환경은 서버가 읽는 값을 모두 적는다. 셸의 PRESENTATION_CONTENT·HUB_CACHE_DIR 는 쓰지 않는다
	// 두 프로젝트를 함께 골라도 각 엔진을 쓰는 허브로 보낸다. 같은 캐시의 키에는 엔진과 판이 들어간다.
	webServer: servers,
	projects: [
		{ name: 'chrome', use: { ...devices['Desktop Chrome'], channel: 'chrome', deviceScaleFactor: 1 } },
		...(webkit ? [{ name: 'webkit', use: { ...devices['Desktop Safari'], baseURL: url(WEBKIT_PORT), deviceScaleFactor: 1 } }] : [])
	]
});
