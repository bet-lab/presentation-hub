// pnpm check:scenes 의 본체(checkScenesMain)가 빌드한 세대에서 그려 볼 장면을 고르고 결과를 알리는 길. 실제 빌더로 시험용
// 내용의 복사본을 빌드하고, 그려 보는 일은 가짜에 맡긴다(브라우저가 필요 없다). 실제 Chrome 으로 그리는 것은 e2e 가 본다.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { scanScenes } from '../../src/slices/scene-catalog/index.server.ts';
import { checkScenesMain, type CheckScenes } from '../../src/slices/stage-build/index.server.ts';
import { HUB } from '../helpers/build.ts';
import { copyFixtureContent } from '../helpers/content.ts';
import { HUB_THEME_CONTRACT } from '../helpers/theme.ts';

const cleanups: (() => Promise<void>)[] = [];
afterAll(async () => {
	for (const cleanup of cleanups.toReversed()) await cleanup();
});
afterEach(() => {
	vi.restoreAllMocks();
});

type ListScenes = Parameters<typeof checkScenesMain>[4];

const MODULE = pathToFileURL(join(HUB, 'package.json')).href;

// 받은 장면을 모두 통과로 치고, 미리보기가 null 인 장면만 건너뛴 것으로 적는 가짜. 무엇을 그리라고 받았는지 남긴다
const fakeDraw = (): { draw: CheckScenes; asked: string[][] } => {
	const asked: string[][] = [];
	const draw: CheckScenes = async (o) => {
		asked.push(o.scenes);
		return { ok: true, failures: [], skipped: o.scenes.filter((id) => o.manifest.scenes[id]?.preview === null) };
	};
	return { draw, asked };
};

async function content(): Promise<string> {
	const copy = await copyFixtureContent();
	cleanups.push(copy.cleanup);
	return copy.root;
}

/** 표준 출력에 쓴 글을 모으며 명령의 본체를 돌린다 */
async function run(root: string, listScenes: ListScenes, draw: CheckScenes): Promise<{ code: number; output: string }> {
	const lines: string[] = [];
	vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
		lines.push(String(chunk));
		return true;
	});
	const code = await checkScenesMain(['--content', root], {}, HUB, MODULE, listScenes, HUB_THEME_CONTRACT, draw);
	return { code, output: lines.join('') };
}

describe('pnpm check:scenes 의 본체', { timeout: 300_000 }, () => {
	it('시험용 내용에서는 그 폴더의 장면만 그리라고 넘기고, 미리보기가 없는 장면은 건너뛴 것으로 알리며 통과한다', async () => {
		const { draw, asked } = fakeDraw();
		const ran = await run(await content(), scanScenes, draw);
		expect(ran.output).toContain('그려 보는 검사: 통과');
		expect(ran.code).toBe(0);
		expect(asked).toHaveLength(1);
		expect(asked[0]).toContain('sample-card');
		expect(asked[0]).toContain('raw-canvas');
		expect(asked[0]).not.toContain('title');
		expect(ran.output).toMatch(/그려 보지 않은 장면 \d+개: [a-z0-9, -]*raw-canvas/);
	});

	it('그려 볼 장면은 빌드가 읽은 장면 목록으로 고른다. 목록을 다시 읽으면 다른 목록이 와도 그것을 쓰지 않는다', async () => {
		const root = await content();
		let calls = 0;
		// 빌드한 뒤의 읽기는 sample-card 가 빠지고 미리보기가 없던 raw-canvas 에 미리보기가 생긴 목록을 준다(빌드 도중 파일이 바뀐 꼴)
		const listScenes: ListScenes = async (roots) => {
			calls += 1;
			const listed = await scanScenes(roots);
			if (calls === 1 || !listed.ok) return listed;
			const scenes = listed.list.scenes
				.filter((scene) => scene.id !== 'sample-card')
				.map((scene) => (scene.id === 'raw-canvas' ? { ...scene, preview: join(scene.dir, 'preview.json') } : scene));
			return { ok: true, list: { scenes } };
		};
		const { draw, asked } = fakeDraw();
		const ran = await run(root, listScenes, draw);
		expect(ran.output).toContain('그려 보는 검사: 통과');
		expect(ran.code).toBe(0);
		expect(asked).toHaveLength(1);
		expect(asked[0]).toContain('sample-card');
		// 빌드한 세대에서 raw-canvas 는 미리보기가 없다. 빌드한 목록으로 보면 건너뛴 통과이고, 다시 읽은 목록으로 보면 null 미리보기의 실패다
		expect(ran.output).toMatch(/그려 보지 않은 장면 \d+개: [a-z0-9, -]*raw-canvas/);
		expect(ran.output).not.toContain('[render-failed] raw-canvas');
	});

	it('빌드가 장면 목록을 읽지 못하면 그려 보지 않고 실패로 끝낸다(그릴 것이 없는 통과로 두지 않는다)', async () => {
		const root = await content();
		for (const listScenes of [
			async (): ReturnType<ListScenes> => ({ ok: false, errors: ['scenes/ 를 읽지 못했다'] }),
			async (): ReturnType<ListScenes> => {
				throw new Error('EACCES: scenes/');
			}
		]) {
			const { draw, asked } = fakeDraw();
			const ran = await run(root, listScenes, draw).catch((error: unknown) => ({ code: null, output: String(error) }));
			expect(ran.output).toContain('scenes/');
			expect(ran.output).not.toContain('그려 보는 검사: 통과');
			expect(ran.code).not.toBe(0);
			expect(asked).toEqual([]);
			vi.restoreAllMocks();
		}
	});

	it('값이 null 인 preview.json 은 미리보기가 없는 장면처럼 건너뛰지 않고 그리지 못한 장면으로 실패한다', async () => {
		const root = await content();
		await writeFile(join(root, 'scenes/sample-card/preview.json'), 'null\n');
		const { draw } = fakeDraw();
		const ran = await run(root, scanScenes, draw);
		expect(ran.output).toMatch(/^\[render-failed\] sample-card: .*preview\.json/m);
		expect(ran.output).toContain('그려 보는 검사: 실패(찾은 것 1건)');
		expect(ran.output).not.toMatch(/그려 보지 않은 장면[^\n]*sample-card/);
		expect(ran.code).toBe(1);
	});
});
