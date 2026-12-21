/** 실제 전환 시험 덱의 정지 자리를 허브·HTML·압축을 푼 ZIP에서 같은 엔진으로 다시 그린다. */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type TestInfo } from '@playwright/test';
import { createBakeVerifier } from '../../src/slices/capture/index.server.ts';
import { runAutoBake } from '../../src/slices/stage-build/index.server.ts';
import { HUB, tempDir } from './build.ts';

export async function compareTransitionStops(
	info: TestInfo, engine: string, url: string, contentRoot: string, id: string, height: number, segmentIds: string[]
) {
	info.setTimeout(120_000);
	if (engine !== 'chromium' && engine !== 'webkit') throw new Error('검사 엔진이 아니다');
	const work = await tempDir('ph-transition-stops-');
	const verifier = createBakeVerifier(engine);
	try {
		const stagingDir = join(work.dir, 'output');
		await mkdir(stagingDir);
		const built = await runAutoBake({ hubRoot: HUB, contentRoot, cacheDir: join(work.dir, 'cache'), stagingDir, id });
		expect(built.ok, JSON.stringify(built)).toBe(true);
		const report = await verifier.compare({
			url: url + '/decks/' + id + '/capture',
			htmlPath: join(stagingDir, 'deck.html'), zipPath: join(stagingDir, 'deck.zip'),
			canvas: { w: 1280, h: height }, segmentIds, diagnosticsDir: info.outputPath('evidence')
		});
		await writeFile(info.outputPath(id + '-stops.json'), JSON.stringify(report, null, 2));
		expect(report.failures).toEqual([]);
		expect(report.ok).toBe(true);
		expect(report.checks).toHaveLength(segmentIds.length * 5);
		for (const [stop, segmentId] of segmentIds.entries()) {
			for (const format of ['inline', 'folder']) {
				expect(report.checks).toContainEqual({ format, stop, segmentId, phase: 'compare', pixels: 0, channel: 0 });
			}
		}
	} finally {
		await verifier.close();
		await work.cleanup();
	}
}
