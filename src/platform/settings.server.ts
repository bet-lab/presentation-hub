import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// 환경 변수에서 허브의 설정을 읽는다. 경로는 모두 실제 경로로 푼다(심볼릭 링크, 상대 경로, 끝 슬래시를 정리한다).
// testPages 는 시험용 페이지(/test-pages/)를 여는지다. HUB_TEST_PAGES 의 값이 정확히 1 일 때만 연다(브라우저 시험과 시험용 페이지의 통합 시험이 켠다).
// 허브가 썸네일을 찍는 브라우저. 기본은 설치된 Chrome이다.
// watchLimit 는 라이브 말고 동시에 감시 빌드를 돌리는 작업 공간의 수다.
export type HubSettings = {
	hubRoot: string;
	contentRoot: string;
	cacheDir: string;
	testPages: boolean;
	captureEngine: 'chromium' | 'webkit';
	watchLimit: number;
};

const HUB_PACKAGE = 'presentation-hub';

/** HUB_WATCH_LIMIT 가 없거나 꼴이 틀리거나 범위 밖일 때의 한도. 잰 결과로 다시 정할 값이라 여기 한 곳에 둔다 */
const DEFAULT_WATCH_LIMIT = 4;
/** 감시 한도의 위 끝. 작업 공간 하나가 감시 둘(허브의 src/, 그 내용 뿌리)과 빌더 프로세스를 쓴다. 잘못 준 값이 기기를 막지 않게 한다 */
const MAX_WATCH_LIMIT = 16;

/** 타이머 범위를 넘는 값은 Node가 1ms로 줄이므로 기본 지연을 쓰도록 돌려보낸다. */
function timerDelay(raw?: string): number | undefined {
	if (!raw || !/^[0-9]+$/.test(raw)) return undefined;
	const ms = Number(raw);
	return ms > 0 && ms <= 2_147_483_647 ? ms : undefined;
}

/** 기기별 자동 저장 지연. */
export const autoSaveDelay = (env: NodeJS.ProcessEnv) => timerDelay(env.HUB_AUTOSAVE_MS);

/** 허브가 켜지면 첫 저장의 검사와 최근 실험을 미리 마련한다. 허브를 자주 켰다 끄는 곳에서는 0으로 끈다. */
export const warmsUp = (env: NodeJS.ProcessEnv) => env.HUB_WARM_UP !== '0';

/** 정리 주기는 타이머 범위 안에서만 바꾼다. 30일의 보관 기한을 줄이는 설정은 격리한 시험 서버 전용이다. */
export function cleanupSettings(env: NodeJS.ProcessEnv) {
	const raw = env.NODE_ENV === 'test' ? env.HUB_TEST_CLEANUP_RETENTION_MS : undefined;
	const keep = raw && /^[0-9]+$/.test(raw) ? Number(raw) : 0;
	return {
		intervalMs: timerDelay(env.HUB_CLEANUP_INTERVAL_MS) ?? 86_400_000,
		retentionMs: Number.isSafeInteger(keep) && keep > 0 ? keep : 30 * 86_400_000
	};
}

/** 원격은 명시적으로 지정한 이름만 사용한다. 서버를 열 때 Git 설정이나 원격 매체 폴더를 탐색하지 않는다. */
export function syncSettings(env: NodeJS.ProcessEnv) {
	const remote = env.HUB_SYNC_REMOTE || null;
	const folder = env.HUB_MEDIA_STORE;
	return {
		remote,
		mediaPlace: folder ? (isAbsolute(folder) ? { folder } : null) : remote ? { remote } : null,
		intervalMs: timerDelay(env.HUB_SYNC_INTERVAL_MS),
		quietMs: timerDelay(env.HUB_SYNC_QUIET_MS)
	};
}

// 0 은 뜻이 없다(열자마자 제 것을 밀어내거나 아무것도 못 연다). 그래서 1 부터다
const readWatchLimit = (raw: string | undefined): number => {
	if (raw === undefined || !/^[0-9]+$/.test(raw)) return DEFAULT_WATCH_LIMIT;
	const limit = Number(raw);
	return limit >= 1 && limit <= MAX_WATCH_LIMIT ? limit : DEFAULT_WATCH_LIMIT;
};

/**
 * file(허브 안의 파일)의 링크를 푼 실제 경로에서 위로 올라가며 허브의 package.json 을 찾는다.
 * 소스(src/)에서 돌 때와 빌드한 묶음(build/)에서 돌 때 깊이가 달라서 층수를 박지 않는다.
 * 내용 폴더의 링크(.hub/check)로 불려도 링크를 먼저 풀므로 허브를 찾는다. 작업 폴더와 환경 변수는 보지 않는다.
 */
export const hubRootFrom = (file: string): string => {
	let dir = dirname(realpathSync.native(file));
	for (;;) {
		const manifest = join(dir, 'package.json');
		if (existsSync(manifest)) {
			const parsed: unknown = JSON.parse(readFileSync(manifest, 'utf8'));
			if (typeof parsed === 'object' && parsed !== null && 'name' in parsed && parsed.name === HUB_PACKAGE) {
				return dir;
			}
		}
		const parent = dirname(dir);
		if (parent === dir) throw new Error('허브 폴더를 찾지 못했다(package.json 의 name 이 presentation-hub 인 조상이 없다)');
		dir = parent;
	}
};

const isMissing = (error: unknown): boolean => error instanceof Error && 'code' in error && error.code === 'ENOENT';

type DirectoryKind = '캐시' | '데이터';

// 캐시와 데이터 폴더는 처음엔 없을 수 있다. 실행 폴더는 이미 있는 폴더여야 한다.
const realDirectory = (path: string, kind: DirectoryKind, allowMissing: boolean): string => {
	const rest: string[] = [];
	let current = path;
	for (;;) {
		try {
			// 게시 때의 비동기 realpath와 같이 디스크에 적힌 대소문자와 문자 조합을 쓴다.
			const real = realpathSync.native(current);
			if (!statSync(real).isDirectory()) throw new Error(`${kind} 경로가 폴더가 아니다`);
			return join(real, ...rest.toReversed());
		} catch (error) {
			const parent = dirname(current);
			// 끊긴 링크나 사라진 폴더를 거친 ..는 새로 만들 수 있는 꼬리가 아니다.
			if (!allowMissing || !isMissing(error) || parent === current || basename(current) === '..' || lstatSync(current, { throwIfNoEntry: false })) {
				throw new Error(`${kind} 경로를 풀지 못했다: ${current}`, { cause: error });
			}
			rest.push(basename(current));
			current = parent;
		}
	}
};

const resolveContentRoot = (env: NodeJS.ProcessEnv, hubRoot: string, cwd: string): string => {
	const given = env.PRESENTATION_CONTENT;
	// 폴더 링크 뒤의 ..는 그 링크를 따라간 뒤에 해석해야 한다.
	const wanted = !given ? join(hubRoot, 'examples/content') : isAbsolute(given) ? given : cwd + sep + given;
	let real: string;
	try {
		real = realpathSync.native(wanted);
	} catch (cause) {
		throw new Error(`내용 폴더가 없다: ${wanted}`, { cause });
	}
	if (!statSync(real).isDirectory()) throw new Error(`내용 경로가 폴더가 아니다: ${wanted}`);
	return real;
};

// 운영체제의 사용자 캐시 폴더
const userCacheHome = (env: NodeJS.ProcessEnv): string => {
	if (process.platform === 'darwin') return join(homedir(), 'Library', 'Caches');
	if (process.platform === 'win32') return env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local');
	return env.XDG_CACHE_HOME !== undefined && env.XDG_CACHE_HOME !== '' ? env.XDG_CACHE_HOME : join(homedir(), '.cache');
};

const withSeparator = (dir: string) => dir.endsWith(sep) ? dir : dir + sep;

function configuredDirPath(given: string, cwd: string, kind: DirectoryKind): string {
	const prefix = withSeparator(cwd);
	const path = isAbsolute(given) ? given : prefix + given;
	if (!path.split(sep).includes('..')) return resolve(path);
	if (!path.startsWith(prefix)) return path;

	// 허브나 내용 폴더에서 실행한 ../cache와 <cwd>/../cache는 모두 그 밖이다.
	// 첫 이름 뒤의 ..까지 접으면 링크의 실제 대상과 보호해야 할 중간 경로가 사라진다.
	const parts = path.slice(prefix.length).split(sep);
	let first = 0;
	while (parts[first] === '' || parts[first] === '.' || parts[first] === '..') first++;
	const head = parts.slice(0, first);
	if (!head.includes('..')) return path;
	const base = join(realDirectory(cwd, kind, false), head.join(sep));
	const tail = parts.slice(first);
	return tail.includes('..') ? withSeparator(base) + tail.join(sep) : join(base, tail.join(sep));
}

/** 링크를 풀기 전의 지정 경로. 굽기는 중간 링크까지 검사해야 하므로 이 경로부터 쓴다. */
export const cacheDirPath = (env: NodeJS.ProcessEnv, cwd: string): string => {
	const given = env.HUB_CACHE_DIR;
	return given ? configuredDirPath(given, cwd, '캐시') : join(userCacheHome(env), 'presentation-hub');
};

/** 허브의 캐시 폴더. HUB_CACHE_DIR 가 없으면 사용자 캐시 폴더 아래 presentation-hub/ 다. 상대 경로는 cwd 기준으로 푼다 */
export const resolveCacheDir = (env: NodeJS.ProcessEnv, cwd: string): string => realDirectory(cacheDirPath(env, cwd), '캐시', true);

/** 지정한 데이터 경로가 지금 가리키는 실제 폴더. 아직 만들지 않은 꼬리도 포함한다. */
export const resolveDataDir = (path: string): string => realDirectory(path, '데이터', true);

/** 허브와 내용의 실제 경로 쌍마다 별도 데이터를 둔다. 지정 경로의 링크는 출력 보호 검사에서 푼다. */
export function dataDirPath(
	env: NodeJS.ProcessEnv, roots: Pick<HubSettings, 'hubRoot' | 'contentRoot'>, cwd = process.cwd()
): string {
	const given = env.HUB_DATA_DIR;
	if (given) return configuredDirPath(given, cwd, '데이터');
	const instance = createHash('sha256').update(JSON.stringify([roots.hubRoot, roots.contentRoot])).digest('hex');
	if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support', HUB_PACKAGE, 'instances', instance);
	if (process.platform === 'win32') {
		return join(env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'presentation-hub-data', instance);
	}
	const home = env.XDG_DATA_HOME || join(homedir(), '.local', 'share');
	return join(home, HUB_PACKAGE, 'instances', instance);
}

/**
 * PRESENTATION_CONTENT 가 없으면 허브의 examples/content 를 쓴다. HUB_CACHE_DIR 가 없으면 사용자 캐시 폴더 아래
 * presentation-hub/ 다. 상대 경로는 cwd 기준으로 푼다. 내용 폴더가 없거나 폴더가 아니면 던진다(설정 오류).
 * HUB_CAPTURE_ENGINE 은 webkit일 때만 WebKit을 쓴다.
 * HUB_WATCH_LIMIT 는 1 이상 16 이하의 정수(숫자만)다. 없거나 꼴이 틀리거나 0 이거나 16 을 넘으면 기본값이다.
 */
export function readHubSettings(env: NodeJS.ProcessEnv, cwd: string = process.cwd()): HubSettings {
	const hubRoot = hubRootFrom(fileURLToPath(import.meta.url));
	return {
		hubRoot,
		contentRoot: resolveContentRoot(env, hubRoot, cwd),
		cacheDir: resolveCacheDir(env, cwd),
		testPages: env.HUB_TEST_PAGES === '1',
		captureEngine: env.HUB_CAPTURE_ENGINE === 'webkit' ? 'webkit' : 'chromium',
		watchLimit: readWatchLimit(env.HUB_WATCH_LIMIT)
	};
}

/** 목록의 그림을 뒤에서 미리 찍는지. HUB_PICTURES_AHEAD 가 0 이면 사람이 볼 때만 찍는다. 시험은 그림이 언제 찍히는지를 세므로 끈다 */
export const picturesAhead = (env: NodeJS.ProcessEnv, building: boolean): boolean => !building && env.HUB_PICTURES_AHEAD !== '0';

/** adapter-node의 수신 주소만 따른다. 외부 요청의 Host나 프록시 헤더는 검증 브라우저로 전달하지 않는다. */
export function liveBakeSettings(env: NodeJS.ProcessEnv, roots: HubSettings, cwd = process.cwd()) {
	const host = env.HOST || '0.0.0.0';
	const local = host === '0.0.0.0' ? '127.0.0.1' : host === '::' ? '::1' : host;
	const address = local.includes(':') ? '[' + local + ']' : local;
	return {
		origin: 'http://' + address + ':' + (env.PORT || '3000'),
		dataDir: dataDirPath(env, roots, cwd),
		cachePath: cacheDirPath(env, cwd),
		skipBake: env.NODE_ENV === 'test' && env.HUB_TEST_SKIP_BAKE === '1'
	};
}
