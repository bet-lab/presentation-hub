/** 동기화 기기 설정은 허브가 여는 위치를 바꾸거나 원격을 자동으로 고르지 않는다. */
import { mkdir, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { syncSettings } from '../../src/platform/settings.server.ts';
import { MediaStoreUnavailable, openSyncStores } from '../../src/slices/media/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { tempDir } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';

it('폴더를 지정하지 않은 허브만 커밋의 원격으로 매체를 주고받고, 폴더가 잘못돼도 원격으로 넘어가지 않는다', () => {
	expect(syncSettings({ HUB_SYNC_REMOTE: 'origin' })).toMatchObject({ remote: 'origin', mediaPlace: { remote: 'origin' } });
	expect(syncSettings({ HUB_SYNC_REMOTE: 'origin', HUB_MEDIA_STORE: '' }).mediaPlace).toEqual({ remote: 'origin' });
	expect(syncSettings({ HUB_SYNC_REMOTE: 'origin', HUB_MEDIA_STORE: 'media' }).mediaPlace).toBeNull();
	expect(syncSettings({})).toMatchObject({ remote: null, mediaPlace: null });
});

it('기기에서 정한 원격과 절대 경로만 쓰고 잘못된 시간은 기본 일정에 맡긴다', () => {
	expect(syncSettings({ HUB_MEDIA_STORE: '/folder' }).remote).toBeNull();
	expect(syncSettings({ HUB_SYNC_REMOTE: 'origin', HUB_MEDIA_STORE: '/folder',
		HUB_SYNC_INTERVAL_MS: '300', HUB_SYNC_QUIET_MS: '200' })).toEqual({
		remote: 'origin', mediaPlace: { folder: '/folder' }, intervalMs: 300, quietMs: 200
	});
	for (const raw of ['', ' ', '0', '2.3', '+1', '-1', '1e3', '2147483648', '1\n']) {
		const settings = syncSettings({ HUB_SYNC_INTERVAL_MS: raw, HUB_SYNC_QUIET_MS: raw, HUB_MEDIA_STORE: 'media' });
		expect(settings.intervalMs).toBeUndefined();
		expect(settings.quietMs).toBeUndefined();
		expect(settings.mediaPlace).toBeNull();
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
		const open = (folder: string | null) => openSyncStores({ place: folder ? { folder } : null, hubRoot, contentRoot }, readCheckout);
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
