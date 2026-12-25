/** 두 서버 사이의 유일한 전달 경로는 임시 Git 원격 하나다. 덱과 매체가 모두 그리로 오간다. */
import { lstat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect } from '@playwright/test';
import { isFile, listFiles } from '../helpers/build.ts';
import { putDeck } from '../helpers/decks.ts';
import { clip, deviceMedia, objectAt, onlyRelation, relationsOf, sha256 } from '../helpers/media-add.ts';
import { test } from '../helpers/synced-hubs.ts';
import { author, checkObjects, checkRemote, checkTree, deck, id, mediaRef, playBakes, playDeck } from '../helpers/synced-media.ts';

test.use({ viewport: { width: 1280, height: 720 } });

test('빈 기기에서 두 실험의 매체를 받아 재생·굽기하고 공유한 실험은 목록의 커밋으로 연다',
	async ({ pair, page, browserName }, info) => {
		info.setTimeout(240_000);
		page.setDefaultTimeout(30_000);
		const { a, b, remote, initial } = pair;
		await a.start();
		const media = await test.step('같은 그림을 이름만 바꿔 넣고 포스터가 같은 두 원본을 각각 반영한다', async () => {
			const first = await a.take('slides');
			const second = await a.take('footage');
			const authored = await author(a, first, second);
			// 원격이 가져오기는 허용하되 main 갱신만 거부한다. 자동 동기화가 먼저 돌아도 게시할 수 없다.
			await a.git(remote, 'config', 'receive.hideRefs', 'refs/heads/main');
			await a.cli(first, 0, 'land');
			await a.cli(second, 0, 'land');
			expect(await a.git(a.root, 'show', '-s', '--format=%P', 'HEAD')).toBe(authored.left + ' ' + authored.right);
			await checkTree(a.root, authored);
			await checkObjects(deviceMedia(a.root), authored.hashes);
			return authored;
		});
		const landed = await a.head();

		await test.step('push 거부 뒤 로컬 병합과 전송된 매체는 남으며 상태 창에서 같은 커밋을 다시 올린다', async () => {
			const endpoint = a.url + '/api/hub/sync';
			await expect.poll(async () => {
				const snapshot = await page.request.get(endpoint);
				return (await snapshot.json()).sync;
			}, { timeout: 30_000, intervals: [500, 1000] }).toMatchObject({
				running: false, report: { state: 'unpublished', stage: 'push', problem: 'push', retry: 'next' }
			});
			const refused = await a.cli(a.home, 1, 'sync');
			expect(refused).toContain('올리지 못함');
			expect(refused).toContain(landed);
			expect(await a.head(remote)).toBe(initial);
			expect(await a.head()).toBe(landed);
			await checkRemote(a, remote, media.hashes);
			await page.goto(a.url + '/decks');
			await page.getByRole('button', { name: '올리지 못함, 동기화 상태' }).click();
			const panel = page.getByRole('dialog', { name: '라이브 상태' });
			await expect(panel.getByRole('heading', { name: '올리지 못함' })).toBeVisible();
			await expect(panel).toHaveCSS('opacity', '1');
			await page.screenshot({ path: info.outputPath('unpublished.png') });
			await a.git(remote, 'config', '--unset', 'receive.hideRefs');
			const [response] = await Promise.all([
				page.waitForResponse((r) => r.url() === endpoint && r.request().method() === 'POST'),
				panel.getByRole('button', { name: '지금 동기화' }).click()
			]);
			// 자동 재시도도 화면을 갱신한다. 버튼으로 보낸 요청의 응답까지 성공해야 한다.
			expect(response.status(), await response.text()).toBe(200);
			const recovered = await response.json();
			expect(recovered.sync.report).toMatchObject({ state: 'synced', stage: 'done' });
			await writeFile(info.outputPath('recovered.json'), JSON.stringify(recovered, null, 2));
			await expect(panel.getByRole('heading', { name: '동기화됨' })).toBeVisible({ timeout: 30_000 });
			await page.screenshot({ path: info.outputPath('recovered.png') });
			expect(await a.head(remote)).toBe(landed);
			await page.goto('about:blank');
		});

		const shared = await test.step('라이브에 없는 영상을 넣은 실험만 공유한다', async () => {
			const root = await a.take('preview');
			const bytes = await clip(a.home, ['red', 'red']);
			const hash = sha256(bytes);
			const text = deck(hash, '빨간 빛');
			const file = join(a.home, 'red.mp4');
			await writeFile(file, bytes);
			await putDeck(root, id, text);
			await a.cli(root, 0, 'media', 'add', file);
			const commit = await a.head(root);
			expect(await a.cli(root, 0, 'share')).toContain(commit);
			expect(await a.git(remote, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads')).toBe(
				`refs/heads/main ${landed}\nrefs/heads/preview ${commit}`
			);
			const relations = await relationsOf(root, hash);
			const hashes = [hash, ...relations.map((r) => r.sha)];
			await checkRemote(a, remote, hashes);
			return { root, text, hash, hashes, relations, commit, play: (await onlyRelation(root, hash, 'play')).sha };
		});

		await test.step('빈 기기는 동기화로 라이브의 원본과 파생본만 받아 실제 발표를 연다', async () => {
			await b.start();
			expect(await b.head()).toBe(initial);
			expect(await listFiles(deviceMedia(b.root))).toEqual([]);
			for (const hash of [media.webp, media.play]) {
				expect((await page.request.get(b.url + '/media/' + hash)).status()).toBe(404);
			}
			expect(await b.cli(b.home, 0, 'sync')).toContain(landed);
			expect(await b.head()).toBe(landed);
			expect(await b.git(b.root, 'status', '--porcelain')).toBe('');
			await checkTree(b.root, media);
			await checkObjects(deviceMedia(b.root), media.hashes);
			expect(await b.git(b.root, 'for-each-ref', 'refs/hub')).toBe('');
			await playDeck(page, b.url + '/decks/' + id + '/present', info, 'live', media, 'blue');
		});

		await test.step('실험의 매체 변조를 거절하고 복구 후 목록에서 고른 커밋만 연다', async () => {
			const known = { experiments: [{ name: 'preview', commit: shared.commit }] };
			expect(JSON.parse(await b.cli(b.home, 0, 'shared'))).toEqual(known);
			const workspace = join(b.root + '.workspaces', 'preview');
			await expect(lstat(workspace)).rejects.toMatchObject({ code: 'ENOENT' });
			expect(await isFile(objectAt(deviceMedia(b.root), shared.hash))).toBe(false);

			// B가 목록을 읽은 뒤 원격을 한 번 더 옮긴다. 첫 열기는 원격의 새 끝을 따라가면 안 된다.
			await putDeck(shared.root, id, deck(shared.hash, '나중에 바뀐 제목'));
			await a.cli(shared.root, 0, 'share');
			const next = await a.git(remote, 'rev-parse', 'refs/heads/preview');
			expect(next).not.toBe(shared.commit);
			expect(JSON.parse(await b.cli(b.home, 0, 'shared'))).toEqual(known);

			const ref = mediaRef(shared.hash);
			const original = await a.git(remote, 'rev-parse', ref);
			await a.git(remote, 'update-ref', ref, await a.git(remote, 'rev-parse', mediaRef(media.play)));
			expect(await b.cli(b.home, 1, 'try', 'preview')).toContain('거절됐습니다 (409)');
			await expect(lstat(workspace)).rejects.toMatchObject({ code: 'ENOENT' });
			expect(await b.git(b.root, 'branch', '--list', 'preview')).toBe('');
			expect(await isFile(objectAt(deviceMedia(b.root), shared.hash))).toBe(false);
			await a.git(remote, 'update-ref', ref, original);
			const opened = await b.take('preview');
			expect(await b.head(opened)).toBe(shared.commit);
			expect(await b.head()).toBe(landed);
			await checkTree(opened, {
				text: shared.text, hashes: [...media.hashes, ...shared.hashes], relations: [...media.relations, ...shared.relations]
			});
			await checkObjects(deviceMedia(b.root), shared.hashes);
			await playDeck(page, b.url + '/w/preview/decks/' + id + '/present', info, 'workspace',
				{ webp: media.webp, play: shared.play }, 'red');
		});

		await test.step('자동 굽기한 라이브 HTML과 ZIP의 그림과 영상은 오프라인에서도 같다', async () => {
			await playBakes(b, page, info, browserName, media);
		});
	});
