import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readHubSettings } from '../../src/platform/settings.server.ts';
import { scanScenes } from '../../src/slices/scene-catalog/index.server.ts';
import { copyFixtureContent } from '../helpers/content.ts';

const HUB = realpathSync(join(import.meta.dirname, '../..'));

const scan = async (env: NodeJS.ProcessEnv, cwd?: string) => {
	const settings = readHubSettings(env, cwd);
	return scanScenes({ hubScenes: join(settings.hubRoot, 'src/scenes'), contentScenes: join(settings.contentRoot, 'scenes') });
};

let tmp: string;

beforeEach(() => {
	tmp = realpathSync(mkdtempSync(join(tmpdir(), 'ph-scan-')));
});

afterEach(() => rmSync(tmp, { recursive: true, force: true }));

const writeScene = (root: string, name: string, files: string[]): void => {
	const dir = join(root, 'scenes', name);
	mkdirSync(dir, { recursive: true });
	for (const file of files) writeFileSync(join(dir, file), '');
};

describe('scanScenes', () => {
	it('기본 예제 폴더에서 허브의 기본 장면 넷과 sample-card 를 얻는다', async () => {
		const result = await scan({});
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.list.scenes.map((s) => [s.id, s.root, s.entry])).toEqual([
			['pan-board', 'hub', 'svelte'],
			['placeholder', 'hub', 'svelte'],
			['sample-card', 'content', 'svelte'],
			['title', 'hub', 'svelte'],
			['two-column', 'hub', 'svelte']
		]);
		const title = result.list.scenes.find((s) => s.id === 'title');
		expect(title?.dir).toBe(join(HUB, 'src/scenes/title'));
		expect(title?.preview).toBe(join(HUB, 'src/scenes/title/preview.json'));
	});

	it('내용 경로가 심볼릭 링크, 상대 경로, 끝 슬래시여도 같은 목록을 얻는다', async () => {
		const real = join(tmp, 'content');
		writeScene(real, 'alpha', ['scene.ts', 'Scene.svelte']);
		writeScene(real, 'beta', ['scene.ts', 'mount.ts', 'preview.json']);
		symlinkSync(real, join(tmp, 'link'));

		const direct = await scan({ PRESENTATION_CONTENT: real });
		expect(direct.ok).toBe(true);
		if (!direct.ok) return;
		expect(direct.list.scenes.filter((s) => s.root === 'content').map((s) => s.id)).toEqual(['alpha', 'beta']);

		expect(await scan({ PRESENTATION_CONTENT: join(tmp, 'link') })).toEqual(direct);
		expect(await scan({ PRESENTATION_CONTENT: `${real}/` })).toEqual(direct);
		expect(await scan({ PRESENTATION_CONTENT: 'content/' }, tmp)).toEqual(direct);
		expect(await scan({ PRESENTATION_CONTENT: relative(process.cwd(), real) })).toEqual(direct);
	});

	it('scenes 폴더가 없는 내용 폴더는 허브 장면만 얻는다', async () => {
		mkdirSync(join(tmp, 'content'));
		const result = await scan({ PRESENTATION_CONTENT: join(tmp, 'content') });
		expect(result.ok && result.list.scenes.map((s) => s.id)).toEqual(['pan-board', 'placeholder', 'title', 'two-column']);
	});

	it('운영체제 파일과 쓰다 만 폴더와 파일은 건너뛴다', async () => {
		const real = join(tmp, 'content');
		writeScene(real, 'ok', ['scene.ts', 'Scene.svelte']);
		writeScene(real, '_draft', ['scene.ts', 'Scene.svelte']);
		writeScene(real, 'node_modules', ['scene.ts', 'Scene.svelte']);
		writeScene(real, 'half', ['scene.ts']);
		writeFileSync(join(real, 'scenes', '.DS_Store'), '');
		writeFileSync(join(real, 'scenes', 'loose.ts'), '');
		const result = await scan({ PRESENTATION_CONTENT: real });
		expect(result.ok && result.list.scenes.filter((s) => s.root === 'content').map((s) => s.id)).toEqual(['ok']);
	});

	it('제자리 밖을 가리키는 폴더 링크는 건너뛴다', async () => {
		const real = join(tmp, 'content');
		writeScene(real, 'ok', ['scene.ts', 'Scene.svelte']);
		writeScene(join(tmp, 'elsewhere'), 'outside', ['scene.ts', 'Scene.svelte']);
		symlinkSync(join(tmp, 'elsewhere', 'scenes', 'outside'), join(real, 'scenes', 'outside'));
		const result = await scan({ PRESENTATION_CONTENT: real });
		expect(result.ok && result.list.scenes.filter((s) => s.root === 'content').map((s) => s.id)).toEqual(['ok']);
	});

	it('두 뿌리에 같은 id 가 있으면 실패로 돌려준다', async () => {
		const real = join(tmp, 'content');
		writeScene(real, 'title', ['scene.ts', 'Scene.svelte']);
		const result = await scan({ PRESENTATION_CONTENT: real });
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.errors).toHaveLength(1);
		expect(result.errors[0]).toContain('title');
	});

	it('시험용 내용 사본에서 sample-card 를 얻고 그 폴더가 제 의존성을 가진다', async () => {
		const content = await copyFixtureContent();
		try {
			const result = await scan({ PRESENTATION_CONTENT: content.root });
			expect(result.ok && result.list.scenes.map((s) => s.id)).toEqual([
				'css-motion',
				'lerp-card',
				'media-card',
				'pan-board',
				'placeholder',
				'probe-media',
				'progress-part',
				'raw-canvas',
				'sample-card',
				'title',
				'two-column',
				'webgl-probe'
			]);
			// 허브의 작업 공간이 아니라 이 폴더의 잠금 파일로 깔렸다
			expect(existsSync(join(content.root, 'node_modules/d3-interpolate/package.json'))).toBe(true);
			expect(existsSync(join(content.root, 'node_modules/@types/d3-interpolate/package.json'))).toBe(true);
			expect(content.root.startsWith(HUB)).toBe(false);
		} finally {
			await content.cleanup();
		}
	});
});
