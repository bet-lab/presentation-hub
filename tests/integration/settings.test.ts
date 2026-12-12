import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readHubSettings } from '../../src/platform/settings.server.ts';

const HUB = realpathSync(join(import.meta.dirname, '../..'));

let tmp: string;

beforeEach(() => {
	// 실제 경로로 둔다. macOS 의 /var 는 /private/var 로 풀린다.
	tmp = realpathSync(mkdtempSync(join(tmpdir(), 'ph-settings-')));
	mkdirSync(join(tmp, 'content'));
});

afterEach(() => rmSync(tmp, { recursive: true, force: true }));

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

	it('HUB_CACHE_DIR 가 없으면 사용자 캐시 폴더 아래 presentation-hub 다', () => {
		const dir = readHubSettings({}).cacheDir;
		expect(dir.endsWith('presentation-hub')).toBe(true);
		expect(dir.startsWith(HUB)).toBe(false);
	});
});
