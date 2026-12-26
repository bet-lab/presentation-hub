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
	it('기본 예제 폴더에서 허브의 기본 장면 열둘과 sample-card 를 얻는다', async () => {
		const result = await scan({});
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.list.scenes.map((s) => [s.id, s.root, s.entry])).toEqual([
			['big-number', 'hub', 'svelte'],
			['chart', 'hub', 'svelte'],
			['comparison', 'hub', 'svelte'],
			['free-layout', 'hub', 'svelte'],
			['full-image', 'hub', 'svelte'],
			['key-question', 'hub', 'svelte'],
			['pan-board', 'hub', 'svelte'],
			['placeholder', 'hub', 'svelte'],
			['sample-card', 'content', 'svelte'],
			['section', 'hub', 'svelte'],
			['timeline', 'hub', 'svelte'],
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
		expect(result.ok && result.list.scenes.map((s) => s.id)).toEqual(['big-number', 'chart', 'comparison', 'free-layout', 'full-image', 'key-question', 'pan-board', 'placeholder', 'section', 'timeline', 'title', 'two-column']);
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
		// 원래 장면이 아닌 폴더는 알리지 않고, 고칠 것이 있는 폴더만 까닭과 함께 알린다
		expect(result.skipped.map((item) => item.path)).toEqual(['half']);
	});

	it('제자리 밖을 가리키는 폴더 링크는 건너뛴다', async () => {
		const real = join(tmp, 'content');
		writeScene(real, 'ok', ['scene.ts', 'Scene.svelte']);
		writeScene(join(tmp, 'elsewhere'), 'outside', ['scene.ts', 'Scene.svelte']);
		symlinkSync(join(tmp, 'elsewhere', 'scenes', 'outside'), join(real, 'scenes', 'outside'));
		const result = await scan({ PRESENTATION_CONTENT: real });
		expect(result.ok && result.list.scenes.filter((s) => s.root === 'content').map((s) => s.id)).toEqual(['ok']);
	});

	it('장면 폴더 안의 파일 링크는 목록에 들고, 장면 폴더 밖을 가리키는 파일 링크는 들지 않는다', async () => {
		const real = join(tmp, 'content');
		// 진입 파일과 미리 보기가 같은 폴더 안의 파일을 가리키는 링크다
		writeScene(real, 'inside', ['scene.ts', 'body.svelte', 'props.json']);
		symlinkSync(join(real, 'scenes', 'inside', 'body.svelte'), join(real, 'scenes', 'inside', 'Scene.svelte'));
		symlinkSync('props.json', join(real, 'scenes', 'inside', 'preview.json'));
		// 진입 파일이 장면 폴더 밖(내용 뿌리 밖)을 가리킨다. 진입 파일이 없는 폴더라 장면이 아니다
		writeScene(join(tmp, 'elsewhere'), 'outside', ['Scene.svelte', 'preview.json']);
		writeScene(real, 'leaky', ['scene.ts']);
		symlinkSync(join(tmp, 'elsewhere', 'scenes', 'outside', 'Scene.svelte'), join(real, 'scenes', 'leaky', 'Scene.svelte'));
		// 미리 보기만 밖을 가리킨다. 장면이지만 미리 보기는 없다
		writeScene(real, 'peek', ['scene.ts', 'Scene.svelte']);
		symlinkSync(join(tmp, 'elsewhere', 'scenes', 'outside', 'preview.json'), join(real, 'scenes', 'peek', 'preview.json'));
		// 같은 내용 뿌리 안이어도 다른 장면 폴더의 파일이면 그 장면 폴더 밖이다
		writeScene(real, 'sibling', ['scene.ts']);
		symlinkSync(join(real, 'scenes', 'inside', 'body.svelte'), join(real, 'scenes', 'sibling', 'Scene.svelte'));

		const result = await scan({ PRESENTATION_CONTENT: real });
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.skipped).toEqual(expect.arrayContaining(['leaky/Scene.svelte', 'peek/preview.json', 'sibling/Scene.svelte'].map(
			(path) => ({ root: 'content', path, reason: expect.stringContaining('밖') })
		)));
		expect(JSON.stringify(result.skipped)).not.toContain(tmp);
		const content = result.list.scenes.filter((s) => s.root === 'content');
		expect(content.map((s) => [s.id, s.entry, s.preview])).toEqual([
			['inside', 'svelte', join(real, 'scenes', 'inside', 'preview.json')],
			['peek', 'svelte', null]
		]);
	});

	it('밖에 나갔다 돌아오는 링크와 순환 링크는 대상 대신 상대 이름과 사유를 남긴다', async () => {
		const root = join(tmp, 'content');
		writeScene(root, 'ok', ['scene.ts', 'Scene.svelte', 'props.json', 'odd\\name']);
		const dir = join(root, 'scenes/ok');
		symlinkSync(join(dir, 'props.json'), join(tmp, 'outside'));
		symlinkSync(join(tmp, 'outside'), join(dir, 'preview.json'));
		symlinkSync('loop', join(root, 'scenes/loop'));
		const result = await scan({ PRESENTATION_CONTENT: root });
		expect(result.ok && result.list.scenes.find((scene) => scene.id === 'ok')?.preview).toBeNull();
		expect(result.skipped).toEqual(expect.arrayContaining([
			expect.objectContaining({ path: 'ok/odd\\name', reason: expect.stringContaining('이름') }),
			expect.objectContaining({ path: 'ok/preview.json', reason: expect.stringContaining('밖') }),
			expect.objectContaining({ path: 'loop', reason: expect.stringContaining('순환') })
		]));
		expect(JSON.stringify(result.skipped)).not.toContain(tmp);
	});

	it('두 뿌리에 같은 id 가 있으면 실패로 돌려준다', async () => {
		const real = join(tmp, 'content');
		writeScene(real, 'title', ['scene.ts', 'Scene.svelte']);
		const result = await scan({ PRESENTATION_CONTENT: real });
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.errors).toHaveLength(1);
		expect(result.errors[0]).toMatchObject({ scene: 'title', message: expect.stringContaining('title') });
	});

	it('시험용 내용 사본에서 sample-card 를 얻고 그 폴더가 제 의존성을 가진다', async () => {
		const content = await copyFixtureContent();
		try {
			const result = await scan({ PRESENTATION_CONTENT: content.root });
			expect(result.ok && result.list.scenes.map((s) => s.id)).toEqual([
				'big-number',
				'chart',
				'comparison',
				'css-motion',
				'free-layout',
				'full-image',
				'key-question',
				'lerp-card',
				'media-card',
				'pan-board',
				'placeholder',
				'probe-media',
				'progress-part',
				'raw-canvas',
				'sample-card',
				'section',
				'timeline',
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
