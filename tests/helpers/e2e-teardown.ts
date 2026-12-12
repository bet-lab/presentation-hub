import { rm } from 'node:fs/promises';
import { basename } from 'node:path';

// playwright.config.ts 가 만든 세대 캐시를 지운다. 그 설정이 만든 이름일 때만 지운다.
export default async function teardown(): Promise<void> {
	const dir = process.env.PH_E2E_CACHE;
	if (dir === undefined || !basename(dir).startsWith('ph-e2e-cache-')) return;
	await rm(dir, { recursive: true, force: true });
}
