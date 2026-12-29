/** 실제 배포 빌더와 자동 굽기 자식을 교체한다. 덱과 캐시·데이터 폴더는 재시작마다 그대로 둔다. */
import { execFileSync } from 'node:child_process';
import { appendFile, cp, mkdir, readFile, readlink, rename, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { unzipSync } from 'fflate';
import { expect, it, vi, type TestContext } from 'vitest';
import { bakePorts } from '../../src/apps/cli/bake-ports.ts';
import { listDecks } from '../../src/apps/decks.server.ts';
import * as child from '../../src/slices/stage-build/auto-bake-process.server.ts';
import { bakeCode } from '../../src/slices/stage-build/bake-code.server.ts';
import { createLiveBakes, type LiveVerifier } from '../../src/slices/stage-build/index.server.ts';
import { HUB, copyExampleContent, tempDir } from '../helpers/build.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';

async function setup({ onTestFinished }: TestContext) {
	const tmp = await tempDir('ph-offline-code-');
	onTestFinished(tmp.cleanup);
	const content = await copyExampleContent();
	onTestFinished(content.cleanup);
	const contentRoot = content.root;
	await rename(join(contentRoot, 'decks'), join(contentRoot, 'unused'));
	await putDeck(contentRoot, 'test', deckJson({
		id: 'test', title: 'A', segments: [{ id: 'one', scene: 'title', sceneVersion: 1, seed: 1, props: { title: 'A' }, beats: [] }]
	}));

	const hubRoot = join(tmp.dir, 'hub');
	await mkdir(hubRoot);
	for (const file of ['src', 'package.json', 'pnpm-lock.yaml', 'vite.builder.config.ts']) {
		await cp(join(HUB, file), join(hubRoot, file), { recursive: true, filter: (path) => !path.endsWith('node_modules') });
	}
	await symlink(join(HUB, 'node_modules'), join(hubRoot, 'node_modules'), 'dir');
	const build = () => execFileSync(process.execPath, [
		join(HUB, 'node_modules/vite/bin/vite.js'), 'build', '--config', 'vite.builder.config.ts'
	], { cwd: hubRoot, env: { ...process.env, NODE_ENV: 'production' } });
	const cacheDir = join(tmp.dir, 'cache');
	const dataDir = join(tmp.dir, 'data');
	const dir = join(dataDir, 'bakes/test');
	const run = vi.spyOn(child, 'runAutoBake');
	onTestFinished(() => run.mockRestore());

	/** 비교 결과만 제어한다. 재시작 뒤 다른 판의 파일을 재사용해도 실패하도록 파일 원문과 굽기 횟수도 확인한다. */
	const restart = async (comparator: string, fail = false) => {
		const version = { engine: 'chromium', browser: '123', comparator } as const;
		const compare = vi.fn<LiveVerifier['compare']>(async () => {
			const at = { stop: 0, segmentId: 'one', pixels: 0, channel: 0 };
			return { version, ok: !fail, checks: [
				{ ...at, format: 'hub', phase: 'repaint' }, { ...at, format: 'inline', phase: 'repaint' },
				{ ...at, format: 'folder', phase: 'repaint' }, { ...at, format: 'inline', phase: 'compare' },
				{ ...at, format: 'folder', phase: 'compare' }
			], failures: fail ? [{ ...at, format: 'folder', phase: 'compare', message: '차이', pixels: 1, channel: 255, evidence: null }] : [] };
		});
		const live = createLiveBakes({
			...bakePorts, hubRoot, contentRoot, builderJs: join(hubRoot, 'build/builder.js'), cacheDir, cachePath: cacheDir, dataDir,
			origin: 'http://localhost', skipBake: false, watchMode: 'poll', publish() {},
			objectHomes: async () => [], candidates: async () => [], derived: async () => [],
			select: async () => ({ media: [], aliases: {} }), verified: async () => true,
			verifier: { version: async () => version, compare, close: async () => {} },
			list: (scenes) => listDecks({ contentRoot, scenes })
		});
		try {
			const status = async () => (await live.decks()).decks[0]?.bake;
			await expect.poll(async () => (await status())?.state, { timeout: 25_000 }).toMatch(/^(ready|failed)$/);
			const latest = join(dir, 'latest');
			const html = await readFile(join(latest, 'deck.html'), 'utf8');
			const zip = await readFile(join(latest, 'deck.zip'));
			return {
				signatures: (await live.generations.current()).generation?.manifest.signatures,
				status: await status(), pointer: await readlink(join(dir, '.current')), compares: compare.mock.calls.length,
				html, zip, index: new TextDecoder().decode(unzipSync(zip)['index.html'])
			};
		} finally {
			await live.close();
		}
	};

	return { build, run, restart, hubRoot };
}

/** 발표자 표시와 연습 회차가 따르는 판을 실제로 내보낸 문서에서 읽는다. */
function presenterRevision(html: string): string {
	const body = /<script type="application\/json" id="ph-data">(.*?)<\/script>/s.exec(html)?.[1];
	if (!body) throw new Error('구운 파일에 덱이 없다');
	const { revision } = JSON.parse(body).data.presenter.baked;
	expect(revision).toMatch(/^[a-f0-9]{64}$/);
	return revision;
}

it('오프라인 진입점과 HTML 조립 코드가 바뀌면 다시 굽되 발표자 기록의 판은 진입점이 바뀔 때만 바꾼다', async (ctx) => {
	const { build, run, restart, hubRoot } = await setup(ctx);
	build();
	const first = await restart('1');
	expect(first.status.state).toBe('ready');
	const player = join(hubRoot, 'src/apps/player/baked.ts');
	await appendFile(player, "\ndocument.body.dataset.revision = 'baked-player-B';\n");
	build();
	const second = await restart('1', true);
	expect(second.status.input).not.toBe(first.status.input);
	expect(second.status.state).toBe('failed');
	expect(presenterRevision(second.html)).not.toBe(presenterRevision(first.html));
	for (const text of [second.html, second.index]) expect(text).toContain('baked-player-B');

	const shell = join(hubRoot, 'src/slices/bake/inline-code.server.ts');
	await writeFile(shell, (await readFile(shell, 'utf8')).replace('<html lang="ko">', '<html lang="ko" data-revision="shell-C">'));
	build();
	const fixed = await restart('1');
	expect(fixed.status.input).not.toBe(second.status.input);
	expect(fixed.status.state).toBe('ready');
	expect(presenterRevision(fixed.index)).toBe(presenterRevision(second.html));
	for (const text of [fixed.html, fixed.index]) expect(text).toContain('shell-C');
	expect(run).toHaveBeenCalledTimes(3);
});

it('허브 잠금 파일만 바뀌면 직접 호출과 배포 빌더 모두 굽기 서명을 갱신하고 이전 실패를 다시 굽는다', async (ctx) => {
	const { build, run, restart, hubRoot } = await setup(ctx);
	const lock = join(hubRoot, 'pnpm-lock.yaml');
	const firstCode = await bakeCode(hubRoot);
	build();
	const failed = await restart('1', true);
	expect(failed.status.state).toBe('failed');
	expect(await bakeCode(hubRoot)).toBe(firstCode);

	await appendFile(lock, '\n# dependency update\n');
	expect(await bakeCode(hubRoot)).not.toBe(firstCode);
	build();
	const fixed = await restart('1');
	expect(fixed.signatures?.bake).not.toBe(failed.signatures?.bake);
	expect(fixed.signatures).toEqual({ ...failed.signatures, bake: fixed.signatures?.bake });
	expect(fixed.status.input).not.toBe(failed.status.input);
	expect(fixed.status.state).toBe('ready');
	expect(fixed.compares).toBe(1);
	expect(run).toHaveBeenCalledTimes(2);

	await rename(lock, lock + '.saved');
	await expect(bakeCode(hubRoot)).rejects.toMatchObject({ code: 'ENOENT' });
});

it('비교기만 바뀌면 두 파일을 공유하고 무관한 장면은 복원하며 ZIP 출력이 바뀌면 다시 굽는다', async (ctx) => {
	const { build, run, restart, hubRoot } = await setup(ctx);
	build();
	const first = await restart('1');
	expect(first.status.state).toBe('ready');
	const verifier = join(hubRoot, 'src/slices/capture/bake-verifier.server.ts');
	const code = await readFile(verifier, 'utf8');
	const changed = code.replace(/const COMPARATOR = '[^']+'/, "const COMPARATOR = 'new-comparator'");
	expect(changed).not.toBe(code);
	await writeFile(verifier, changed);
	build();
	const checked = await restart('2');
	expect(checked.status).toEqual(first.status);
	expect(checked.compares).toBe(1);
	expect(checked.html).toBe(first.html);
	expect(checked.zip.equals(first.zip)).toBe(true);

	await writeFile(join(hubRoot, 'README.md'), 'updated');
	await appendFile(join(hubRoot, 'src/scenes/section/scene.ts'), '\n// unrelated scene\n');
	build();
	const restored = await restart('2');
	expect(restored.pointer).toBe(checked.pointer);
	expect(restored.compares).toBe(0);
	expect(run).toHaveBeenCalledOnce();

	const output = join(hubRoot, 'src/slices/stage-build/bake-output.server.ts');
	await writeFile(output, (await readFile(output, 'utf8')).replace('new ZipDeflate(file)', 'new ZipPassThrough(file)'));
	build();
	const plain = await restart('2');
	expect(plain.status.input).not.toBe(restored.status.input);
	expect(plain.compares).toBe(1);
	expect(run).toHaveBeenCalledTimes(2);
	expect(plain.index).toBe(restored.index);
	// 첫 항목(index.html)의 로컬 파일 헤더에 기록한 압축 방식을 직접 읽는다.
	expect(restored.zip.readUInt16LE(8)).toBe(8);
	expect(plain.zip.readUInt16LE(8)).toBe(0);
});
