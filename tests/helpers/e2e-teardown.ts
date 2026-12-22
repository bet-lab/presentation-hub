import { rm } from 'node:fs/promises';
import { isE2eCache, isE2eData } from './e2e-server.ts';

// playwright.config.ts 가 만든 세대 캐시를 지운다. 브라우저 시험이 만든 캐시일 때만 지운다.
export default async function teardown(): Promise<void> {
	const dir = process.env.PH_E2E_CACHE;
	const data = process.env.PH_E2E_DATA;
	if (isE2eData(data)) await rm(data, { recursive: true, force: true });
	if (isE2eCache(dir)) await rm(dir, { recursive: true, force: true });
}
