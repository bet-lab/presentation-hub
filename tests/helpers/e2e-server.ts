import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { HUB } from './build.ts';

// 브라우저 시험이 함께 쓰는 서버(playwright.config.ts 의 webServer)의 환경을 정한다.
// Playwright 는 서버의 환경을 { ...process.env, ...webServer.env } 로 만든다. 그래서 서버가 읽는 값은 여기서 모두 적어,
// 셸에서 물려받은 내용 폴더(PRESENTATION_CONTENT)나 캐시 폴더(HUB_CACHE_DIR)를 쓰지 않게 한다.

/** 공유 서버가 보여 주는 내용. 늘 이 리포의 예제 내용이다 */
export const EXAMPLE_CONTENT = join(HUB, 'examples/content');

const DATA_PREFIX = 'ph-e2e-data-';
const CACHE_PREFIX = 'ph-e2e-cache-';
const trimEnd = (path: string): string => path.replace(/[\\/]+$/, '');
const TMP_FORMS = new Set([tmpdir(), realpathSync(tmpdir())].map(trimEnd));

/** 브라우저 시험이 만든 세대 캐시다. OS 임시 폴더 바로 아래에 있고 이름이 ph-e2e-cache- 로 시작한다 */
export function isE2eCache(dir: string | undefined): dir is string {
	return dir !== undefined && basename(dir).startsWith(CACHE_PREFIX) && TMP_FORMS.has(dirname(dir));
}

/**
 * 공유 서버의 세대 캐시. 설정은 실행기와 작업자가 따로 읽으므로, 실행기가 처음 만든 것을 환경 변수로 물려받아 함께 쓴다.
 * 물려받은 값이 시험이 만든 캐시가 아니면 새로 만든다.
 */
export function e2eCacheDir(inherited: string | undefined): string {
	return isE2eCache(inherited) ? inherited : mkdtempSync(join(tmpdir(), CACHE_PREFIX));
}

export function isE2eData(dir: string | undefined): dir is string {
	return dir !== undefined && basename(dir).startsWith(DATA_PREFIX) && TMP_FORMS.has(dirname(dir));
}

export function e2eDataDir(inherited: string | undefined): string {
	return isE2eData(inherited) ? inherited : mkdtempSync(join(tmpdir(), DATA_PREFIX));
}

/**
 * 명령에서 고른 프로젝트의 이름. Playwright 는 `--project=이름` 과, 다음 옵션이 나올 때까지 여럿을 늘어놓는 `--project 이름 이름` 을 받는다.
 * 뒤의 꼴에서는 시험 파일도 이름으로 읽힌다. 아는 이름이 있는지만 본다.
 */
export function chosenProjects(argv: readonly string[]): Set<string> {
	const names = new Set<string>();
	let listing = false;
	for (const arg of argv) {
		if (arg.startsWith('--project=')) names.add(arg.slice('--project='.length));
		if (arg.startsWith('-')) listing = arg === '--project';
		else if (listing) names.add(arg);
	}
	return names;
}

/** 공유 서버의 환경. 서버가 읽는 값을 모두 적는다 */
export function sharedServerEnv(o: { port: string; cacheDir: string; dataDir: string; engine: string }): Record<string, string> {
	return {
		HOST: '127.0.0.1',
		PORT: o.port,
		PRESENTATION_CONTENT: EXAMPLE_CONTENT,
		HUB_CACHE_DIR: o.cacheDir,
		HUB_DATA_DIR: join(o.dataDir, o.engine),
		HUB_TEST_SKIP_BAKE: '',
		HUB_PICTURES_AHEAD: '0',
		// 플레이어를 넣은 시험용 페이지(/test-pages/embed)를 연다
		HUB_TEST_PAGES: '1',
		HUB_CAPTURE_ENGINE: o.engine,
		// 빈 값이라 동시에 감시하는 작업 공간의 한도는 기본값이다
		HUB_WATCH_LIMIT: '',
		// 열린 알림 연결이 있어도 1초 뒤에는 끝낸다
		SHUTDOWN_TIMEOUT: '1'
	};
}
