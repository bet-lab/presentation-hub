import { existsSync } from 'node:fs';
import { cp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { FullConfig } from '@playwright/test';
import { isE2eCache, isE2eData } from './e2e-server.ts';

const PICTURES = 'bake-diagnostics';

/**
 * playwright.config.ts 가 만든 세대 캐시와 자료 폴더를 지운다. 브라우저 시험이 만든 것일 때만 지운다.
 * 공유 서버의 자동 굽기가 남긴 비교 그림은 먼저 시험 산출물 폴더에 복사한다. 예제 덱을 굽지 못해 시험이 시작되지 않은
 * 실행에서도 Playwright 가 이 함수를 부르므로, CI 가 올리는 산출물에서 어느 화소가 달랐는지 볼 수 있다.
 */
export default async function teardown({ projects }: FullConfig): Promise<void> {
	const dir = process.env.PH_E2E_CACHE;
	const data = process.env.PH_E2E_DATA;
	if (isE2eData(data)) await rm(data, { recursive: true, force: true });
	if (!isE2eCache(dir)) return;
	const pictures = join(dir, PICTURES);
	if (existsSync(pictures)) {
		// 서버가 아직 살아 있어 복사하는 동안 파일이 바뀔 수 있다. 그림을 못 남긴 것으로 통과한 실행을 실패시키지 않는다
		await cp(pictures, join(projects[0].outputDir, PICTURES), { recursive: true }).catch((error: unknown) => {
			console.warn('자동 굽기의 비교 그림을 남기지 못했다', error);
		});
	}
	await rm(dir, { recursive: true, force: true });
}
