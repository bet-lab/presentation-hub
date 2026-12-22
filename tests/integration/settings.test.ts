import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { autoSaveDelay, cacheDirPath, dataDirPath, hubRootFrom, liveBakeSettings, readHubSettings, resolveCacheDir } from '../../src/platform/settings.server.ts';
import { outsideSources } from '../../src/slices/stage-build/bake-output.server.ts';

const HUB = realpathSync.native(join(import.meta.dirname, '../..'));

let tmp: string;

beforeEach(() => {
	// 실제 경로로 둔다. macOS 의 /var 는 /private/var 로 풀린다.
	tmp = realpathSync(mkdtempSync(join(tmpdir(), 'ph-settings-')));
	mkdirSync(join(tmp, 'content'));
});

afterEach(() => rmSync(tmp, { recursive: true, force: true }));

it('자동 저장은 타이머가 받을 수 있는 양의 정수 밀리초만 설정한다', () => {
	for (const value of ['1', '5000', '2147483647']) expect(autoSaveDelay({ HUB_AUTOSAVE_MS: value })).toBe(Number(value));
	for (const value of [undefined, '', '0', '-1', '1.5', ' 1', '2147483648']) {
		expect(autoSaveDelay({ HUB_AUTOSAVE_MS: value })).toBeUndefined();
	}
});

describe('readHubSettings', () => {
	it('PRESENTATION_CONTENT 가 없으면 examples/content 를 쓴다', () => {
		const expected = join(HUB, 'examples/content');
		expect(readHubSettings({}).contentRoot).toBe(expected);
		expect(readHubSettings({ PRESENTATION_CONTENT: '' }).contentRoot).toBe(expected);
	});

	it('허브 폴더는 이 리포의 실제 경로다', () => {
		expect(readHubSettings({}).hubRoot).toBe(HUB);
	});

	it('상대 경로는 cwd 기준으로 풀고 끝 슬래시를 정리한다', () => {
		expect(readHubSettings({ PRESENTATION_CONTENT: 'content/' }, tmp).contentRoot).toBe(join(tmp, 'content'));
	});

	it('심볼릭 링크는 실제 경로로 푼다', () => {
		symlinkSync(join(tmp, 'content'), join(tmp, 'link'));
		expect(readHubSettings({ PRESENTATION_CONTENT: join(tmp, 'link') }).contentRoot).toBe(join(tmp, 'content'));
	});

	it('내용 뿌리도 디렉터리 링크를 따라간 뒤 ..를 해석한다', () => {
		mkdirSync(join(tmp, 'archive/parts'), { recursive: true });
		mkdirSync(join(tmp, 'archive/content'));
		symlinkSync('archive/parts', join(tmp, 'components'), 'dir');
		symlinkSync('components/../content', join(tmp, 'linked'), 'dir');
		for (const path of ['linked', 'components/../content']) {
			expect(readHubSettings({ PRESENTATION_CONTENT: path }, tmp).contentRoot).toBe(join(tmp, 'archive/content'));
		}
	});

	it('없는 폴더는 경로를 적어 던진다', () => {
		const missing = join(tmp, 'missing');
		expect(() => readHubSettings({ PRESENTATION_CONTENT: missing })).toThrow(missing);
	});

	it('파일을 가리키면 던진다', () => {
		const file = join(tmp, 'file.txt');
		writeFileSync(file, '');
		expect(() => readHubSettings({ PRESENTATION_CONTENT: file })).toThrow('폴더가 아니다');
	});

	it('HUB_CACHE_DIR 는 아직 없는 폴더여도 실제 경로의 조상에 이어 푼다', () => {
		symlinkSync(tmp, join(tmp, 'alias'));
		const settings = readHubSettings({ HUB_CACHE_DIR: join(tmp, 'alias', 'cache', 'deep') });
		expect(settings.cacheDir).toBe(join(tmp, 'cache', 'deep'));
	});

	it.each([
		['PhCache', 'phcache'],
		['발표'.normalize('NFD'), '발표'.normalize('NFC')],
		['자료'.normalize('NFC'), '자료'.normalize('NFD')]
	])('허브와 캐시의 %s와 %s가 같은 폴더인지는 파일 시스템을 따른다', async (disk, given) => {
		const original = join(tmp, disk);
		const path = join(tmp, given);
		mkdirSync(original);
		const same = existsSync(path);
		if (!same) mkdirSync(path);
		const physical = realpathSync.native(same ? original : path);
		symlinkSync(given, join(tmp, 'link'), 'dir');
		writeFileSync(join(path, 'package.json'), '{"name":"presentation-hub"}');
		mkdirSync(join(path, 'build'));
		writeFileSync(join(path, 'build/index.js'), '');
		for (const name of [given, 'link']) {
			expect(hubRootFrom(join(tmp, name, 'build/index.js'))).toBe(physical);
			expect(resolveCacheDir({ HUB_CACHE_DIR: name }, tmp)).toBe(physical);
			const env = { HUB_CACHE_DIR: join(name, 'new/deep') };
			const settings = readHubSettings(env, tmp);
			expect(settings.cacheDir).toBe(join(physical, 'new/deep'));
			const { cachePath } = liveBakeSettings(env, settings, tmp);
			expect(await outsideSources(cachePath, [])).toBe(settings.cacheDir);
		}
	});

	it('허브나 내용 폴더에서 시작하는 ..는 상대·절대 표기 모두 실행 폴더를 벗어난다', () => {
		const roots = { hubRoot: HUB, contentRoot: join(tmp, 'content') };
		for (const cwd of [HUB, roots.contentRoot]) {
			for (const prefix of ['..', cwd + sep + '..', cwd + sep + sep + '..']) {
				const env = { HUB_CACHE_DIR: prefix + sep + 'cache', HUB_DATA_DIR: prefix + sep + 'data' };
				expect(cacheDirPath(env, cwd)).toBe(join(dirname(cwd), 'cache'));
				expect(dataDirPath(env, roots, cwd)).toBe(join(dirname(cwd), 'data'));
			}
		}
	});

	it('실행 폴더를 벗어난 뒤에 만난 이름과 링크는 ..가 뒤따라도 보호 검사에 남긴다', async () => {
		const cwd = join(tmp, 'content');
		const parts = join(tmp, 'volume/parts');
		mkdirSync(parts, { recursive: true });
		symlinkSync('volume/parts', join(tmp, 'bridge'), 'dir');
		for (const prefix of ['./../', cwd + '/./../']) {
			const env = { HUB_CACHE_DIR: prefix + 'bridge/../cache', HUB_DATA_DIR: prefix + 'bridge/../data' };
			const settings = readHubSettings(env, cwd);
			const { cachePath, dataDir } = liveBakeSettings(env, settings, cwd);
			for (const path of [cachePath, dataDir, cacheDirPath({ HUB_CACHE_DIR: prefix + 'content/../cache' }, cwd)]) {
				await expect(outsideSources(path, [cwd, parts])).rejects.toThrow('소스·매체');
			}
			expect(await outsideSources(cachePath, [cwd])).toBe(join(tmp, 'volume/cache'));
			expect(await outsideSources(dataDir, [cwd, settings.cacheDir])).toBe(join(tmp, 'volume/data'));
		}
		expect(existsSync(join(tmp, 'cache'))).toBe(false);
	});

	it('상위 폴더는 실제 실행 위치에서 찾고 실패한 경로의 종류를 알린다', () => {
		const roots = { hubRoot: HUB, contentRoot: join(tmp, 'content') };
		mkdirSync(join(tmp, 'volume/hub'), { recursive: true });
		symlinkSync('volume/hub', join(tmp, 'alias'), 'dir');
		expect(cacheDirPath({ HUB_CACHE_DIR: '../cache' }, join(tmp, 'alias'))).toBe(join(tmp, 'volume/cache'));
		writeFileSync(join(tmp, 'file'), '');
		symlinkSync('loop', join(tmp, 'loop'), 'dir');
		for (const name of ['file', 'loop', 'missing']) {
			const cwd = join(tmp, name);
			expect(() => cacheDirPath({ HUB_CACHE_DIR: '../cache' }, cwd)).toThrow('캐시 경로를 풀지 못했다');
			expect(() => dataDirPath({ HUB_DATA_DIR: '../data' }, roots, cwd)).toThrow('데이터 경로를 풀지 못했다');
		}
	});

	it('캐시의 링크 뒤에 붙은 ..는 링크를 따라간 뒤 풀고 그 앞의 소스 경로도 검사한다', async () => {
		mkdirSync(join(tmp, 'archive/parts'), { recursive: true });
		symlinkSync('archive/parts', join(tmp, 'parts'), 'dir');
		const env = { HUB_CACHE_DIR: 'parts/../new/cache' };
		const settings = readHubSettings(env, tmp);
		expect(settings.cacheDir).toBe(join(tmp, 'archive/new/cache'));
		const { cachePath } = liveBakeSettings(env, settings, tmp);
		await expect(outsideSources(cachePath, [join(tmp, 'archive/parts')])).rejects.toThrow('소스·매체');
		expect(existsSync(settings.cacheDir)).toBe(false);
		expect(await outsideSources(cachePath, [])).toBe(settings.cacheDir);
	});

	it('끊긴 링크·순환·파일과 없는 폴더를 거친 ..는 만들 수 있는 캐시 꼬리로 보지 않는다', () => {
		symlinkSync('gone', join(tmp, 'broken'), 'dir');
		symlinkSync('loop', join(tmp, 'loop'), 'dir');
		writeFileSync(join(tmp, 'file'), '');
		for (const name of ['broken/cache', 'loop/cache', 'file/cache', 'gone/../cache']) {
			expect(() => resolveCacheDir({ HUB_CACHE_DIR: name }, tmp), name).toThrow('캐시 경로를 풀지 못했다');
		}
	});

	// root 는 권한 비트와 무관하게 폴더를 지나므로 권한 오류가 나지 않는다
	it.skipIf(process.getuid?.() === 0)('캐시 경로의 조상이 권한 오류로 읽히지 않으면 삼키지 않고 던진다', () => {
		const locked = join(tmp, 'locked');
		mkdirSync(locked);
		chmodSync(locked, 0o000);
		try {
			expect(() => readHubSettings({ HUB_CACHE_DIR: join(locked, 'cache') })).toThrow(/캐시 경로를 풀지 못했다/);
		} finally {
			chmodSync(locked, 0o700);
		}
	});

	it('HUB_CACHE_DIR 가 없으면 사용자 캐시 폴더 아래 presentation-hub 다', () => {
		const dir = readHubSettings({}).cacheDir;
		expect(dir.endsWith('presentation-hub')).toBe(true);
		expect(dir.startsWith(HUB)).toBe(false);
	});

	it('HUB_TEST_PAGES 는 값이 정확히 1 일 때만 시험용 페이지를 연다', () => {
		expect(readHubSettings({}).testPages).toBe(false);
		for (const value of ['', '0', 'true', 'yes', ' 1', '1 ', '01']) {
			expect(readHubSettings({ HUB_TEST_PAGES: value }).testPages, JSON.stringify(value)).toBe(false);
		}
		expect(readHubSettings({ HUB_TEST_PAGES: '1' }).testPages).toBe(true);
	});

	it('기본 촬영은 Chrome이고 명시한 경우에만 WebKit을 쓴다', () => {
		expect(readHubSettings({}).captureEngine).toBe('chromium');
		expect(readHubSettings({ HUB_CAPTURE_ENGINE: 'webkit' }).captureEngine).toBe('webkit');
		expect(readHubSettings({ HUB_CAPTURE_ENGINE: 'other' }).captureEngine).toBe('chromium');
	});

	it('HUB_WATCH_LIMIT 가 없으면 동시에 감시하는 작업 공간의 한도는 기본값 4 이다', () => {
		expect(readHubSettings({}).watchLimit).toBe(4);
		expect(readHubSettings({ HUB_WATCH_LIMIT: '' }).watchLimit).toBe(4);
	});

	it('HUB_WATCH_LIMIT 는 1 부터 16 까지의 정수를 그대로 쓴다', () => {
		expect(readHubSettings({ HUB_WATCH_LIMIT: '1' }).watchLimit).toBe(1);
		expect(readHubSettings({ HUB_WATCH_LIMIT: '7' }).watchLimit).toBe(7);
		expect(readHubSettings({ HUB_WATCH_LIMIT: '16' }).watchLimit).toBe(16);
	});

	it('HUB_WATCH_LIMIT 가 0 이거나 꼴이 틀리거나 위 끝 16 을 넘으면 기본값이다', () => {
		for (const value of ['0', '00', '-1', '3.5', '1e1', 'abc', ' 3', '3 ', '0x4', '+3', '17', '100']) {
			expect(readHubSettings({ HUB_WATCH_LIMIT: value }).watchLimit, JSON.stringify(value)).toBe(4);
		}
	});
});
