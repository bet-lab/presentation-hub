/** 동기화 기기 설정은 허브가 여는 위치를 바꾸거나 원격을 자동으로 고르지 않는다. */
import { mkdir, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { syncSettings } from '../../src/platform/settings.server.ts';
import { MediaStoreUnavailable, openSyncStores } from '../../src/slices/media/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { tempDir } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';

it('기기에서 정한 원격과 절대 경로만 쓰고 잘못된 시간은 기본 일정에 맡긴다', () => {
	expect(syncSettings({ HUB_MEDIA_STORE: '/folder' }).remote).toBeNull();
	expect(syncSettings({ HUB_SYNC_REMOTE: 'origin', HUB_MEDIA_STORE: '/folder',
		HUB_SYNC_INTERVAL_MS: '300', HUB_SYNC_QUIET_MS: '200' })).toEqual({
		remote: 'origin', mediaFolder: '/folder', intervalMs: 300, quietMs: 200
	});
	for (const raw of ['', ' ', '0', '2.3', '+1', '-1', '1e3', '2147483648', '1\n']) {
		const settings = syncSettings({ HUB_SYNC_INTERVAL_MS: raw, HUB_SYNC_QUIET_MS: raw, HUB_MEDIA_STORE: 'media' });
		expect(settings.intervalMs).toBeUndefined();
		expect(settings.quietMs).toBeUndefined();
		expect(settings.mediaFolder).toBeNull();
	}
});

it('내용·허브·관리 실험과 겹치거나 없는 원격 매체 폴더를 만들거나 열지 않는다', async () => {
	const { dir, cleanup } = await tempDir('ph-sync-folders-');
	try {
		const hubRoot = join(dir, 'hub');
		const contentRoot = join(dir, 'content');
		const folders = [hubRoot, contentRoot, join(contentRoot, 'media'), join(hubRoot, 'files'),
			join(contentRoot + '.workspaces', 'trial'), join(dir, 'store')];
		for (const folder of folders) await mkdir(folder, { recursive: true });
		await gitIn(contentRoot)('init', '-b', 'main');
		const open = (mediaFolder: string | null) => openSyncStores({ mediaFolder, hubRoot, contentRoot }, readCheckout);
		for (const folder of [dir, ...folders.slice(0, -1), null, join(dir, 'missing')]) {
			await expect(open(folder)).rejects.toBeInstanceOf(MediaStoreUnavailable);
		}
		expect(await readdir(dir)).not.toContain('missing');
		const stores = await open(join(dir, 'store'));
		expect(await stores.remote.list()).toEqual([]);
		expect(await stores.device.list()).toEqual([]);
	} finally {
		await cleanup();
	}
});
