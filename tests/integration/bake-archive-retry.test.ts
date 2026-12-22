/** ZIP 해제부터 실제 완료 기록의 게시·복원까지 확인한다. 빌더와 브라우저 화면만 대역을 쓴다. */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { Zip, ZipDeflate } from 'fflate';
import { expect, it, vi } from 'vitest';
import { createBakeVerifier } from '../../src/slices/capture/index.server.ts';
import { runAutoBake } from '../../src/slices/stage-build/auto-bake-process.server.ts';
import { publicationStamp } from '../../src/slices/stage-build/bake-store.server.ts';
import type { LiveInput } from '../../src/slices/stage-build/live-input.server.ts';
import { publishLive } from '../../src/slices/stage-build/live-publish.server.ts';
import { tempDir } from '../helpers/build.ts';

const { failWrite } = vi.hoisted(() => ({ failWrite: vi.fn() }));
vi.mock('node:fs', async (original) => {
	const fs = await original<typeof import('node:fs')>();
	return {
		...fs,
		createWriteStream: (path: string, options: object) => path.endsWith('index.html') && failWrite()
			? new Writable({ write: (_, __, done) => done(Object.assign(new Error('저장 공간 부족'), { code: 'ENOSPC' })) })
			: fs.createWriteStream(path, options)
	};
});
vi.mock('../../src/slices/stage-build/auto-bake-process.server.ts', () => ({ runAutoBake: vi.fn() }));
vi.mock('@playwright/test', () => ({
	webkit: {},
	chromium: { launch: async () => ({
		once: vi.fn(), isConnected: () => true, version: () => '123', close: vi.fn(),
		newContext: async () => ({ newPage: async () => ({ emulateMedia: vi.fn() }), close: vi.fn() })
	}) }
}));
vi.mock('../../src/slices/capture/bake-screen.server.ts', async (original) => {
	const frame = { png: Buffer.alloc(4), rgba: Buffer.alloc(4) };
	return {
		...await original<typeof import('../../src/slices/capture/bake-screen.server.ts')>(),
		bakeScreen: (_: unknown, { format }: { format: string }) => ({
			format, open: async () => true, capture: async () => ({ before: frame, after: frame })
		})
	};
});

function pack() {
	const chunks: Uint8Array[] = [];
	const zip = new Zip((error, bytes) => {
		if (error) throw error;
		chunks.push(bytes);
	});
	const html = new ZipDeflate('index.html');
	zip.add(html);
	html.push(Buffer.from('html'), true);
	zip.end();
	return Buffer.concat(chunks);
}

it.for(['ENOSPC', 'timeout', 'format', 'deflate'])('ZIP %s 실패는 게시 알림에서 재사용하고 재시작·입력 재검사 때 원인별로 처리한다', async (cause, ctx) => {
	const temp = await tempDir('ph-archive-retry-');
	ctx.onTestFinished(temp.cleanup);
	const verifier = createBakeVerifier('chromium');
	ctx.onTestFinished(() => verifier.close());
	const version = await verifier.version();
	expect(version.comparator).not.toBe('bake-rgba-v2');
	const hubRoot = join(temp.dir, 'hub');
	const contentRoot = join(temp.dir, 'content');
	const cacheDir = join(temp.dir, 'cache');
	const dataDir = join(temp.dir, 'data');
	for (const path of [hubRoot, contentRoot, cacheDir]) await mkdir(path);
	const o = {
		hubRoot, contentRoot, cacheDir, cachePath: cacheDir, dataDir, origin: 'http://localhost', verifier,
		readCheckout: async () => null, deckSourcePaths: async () => [], mediaSourcePaths: async () => []
	};
	const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
	const bytes = cause === 'format' ? Buffer.from('broken') : pack();
	// 첫 DEFLATE 블록의 예약된 종류를 넣는다.
	if (cause === 'deflate') bytes[30 + 'index.html'.length] = 7;
	if (cause === 'ENOSPC') failWrite.mockReturnValueOnce(true);
	if (cause === 'timeout') {
		const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(AbortSignal.abort(new DOMException('시간 초과', 'TimeoutError')));
		ctx.onTestFinished(() => timeout.mockRestore());
	}
	const signal = new AbortController().signal;
	const job = { id: 'demo', signal, shutdown: signal, isCurrent: () => true };
	const source: LiveInput = {
		input: 'input', deckHash: hash('deck'), mediaHash: hash('media'), segmentIds: ['one'], hasPlaceholder: false,
		canvas: { w: 1280, h: 720 }, theme: 'default', derived: [], media: [], scenes: [], render: 'player', stageFailed: false, state: 'checking'
	};
	const build = vi.mocked(runAutoBake).mockClear().mockImplementation(async ({ stagingDir }) => {
		await writeFile(join(stagingDir, 'deck.html'), 'html');
		await writeFile(join(stagingDir, 'deck.zip'), bytes);
		return {
			...source, canvas: { w: 1280, h: 720 }, media: [], ok: true, id: job.id, title: '덱', generationId: 'generation', stopSegmentIds: source.segmentIds,
			aliases: {}, htmlHash: hash('html'), zipHash: hash(bytes)
		};
	});
	const run = (stamp?: string) => publishLive(o, job, source, async () => 'generation', () => true, stamp);
	const retry = cause === 'ENOSPC' || cause === 'timeout';
	expect(await run()).toMatchObject({ bake: { state: 'failed' } });
	const stamp = publicationStamp(o, job.id);
	const record = JSON.parse(await readFile(join(dataDir, 'bakes/demo/latest/completion.json'), 'utf8'));
	expect(record.verdict.comparison.failures).toMatchObject([{ format: 'folder', phase: retry ? 'archive-io' : 'archive', stop: null }]);
	expect(await run(stamp)).toMatchObject({ stamp, bake: { state: 'failed' } });
	expect(build).toHaveBeenCalledTimes(1);
	expect(await run()).toMatchObject({ bake: { state: retry ? 'ready' : 'failed' } });
	expect(build).toHaveBeenCalledTimes(retry ? 2 : 1);
});
