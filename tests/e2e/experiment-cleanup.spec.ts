/** 실제 CLI의 확인·복원과 기기별 서버의 삭제 결과를 Git, 파일, 발표 및 정리 화면에서 대조한다. */
import { lstat, mkdir, readFile, utimes, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, mergeTests } from '@playwright/test';
import { cleanAll } from '../helpers/clean-all.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { checkHistory, history, interval, retention, startCleanup, transfer, type Deletion } from '../helpers/experiment-cleanup.ts';
import { deviceMedia, metaPath, objectAt, sha256 } from '../helpers/media-add.ts';
import { test as shared } from '../helpers/synced-hubs.ts';
import { DECK, DECK_FILE, ORIGINAL_TITLE, deck, test as local } from '../helpers/working-copy-e2e.ts';

const test = mergeTests(shared, local);

/** 사용자가 복사하는 두 선택지를 구분하고, 로컬 확인 토큰만 읽는다. */
function confirmation(output: string) {
	const token = /--confirm ([a-f0-9]{64})$/m.exec(output)?.[1];
	if (!token) throw new Error(output);
	return token;
}

/** 보관 목록에 표시한 명령을 그대로 다시 쓸 수 있어야 한다. */
function recovery(output: string) {
	const match = /hub restore (refs\/hub\/trash\/[^ ]+) ([a-f0-9]{40}|[a-f0-9]{64})$/m.exec(output);
	if (!match) throw new Error(output);
	return { ref: match[1], commit: match[2] };
}

test('재저장한 실험과 다른 기기가 갱신한 공유 브랜치를 예전 확인으로 지울 수 없다', async ({ pair, page }, info) => {
	info.setTimeout(240_000);
	const { a, b, store, remote, initial } = pair;
	const name = 'forum';
	const ref = 'refs/heads/' + name;
	const title = (text: string) => deckJson({
		id: name, title: text,
		segments: [{ id: 'start', scene: 'title', sceneVersion: 1, seed: 1, props: { title: text }, beats: [] }]
	});
	await a.start(store);
	const first = await a.take(name);
	await putDeck(first, name, title('첫 발표'));
	await a.cli(first, 0, 'share');
	const original = await a.head(first);
	const preview = await a.cli(first, 0, 'drop', '--preview');
	expect(preview).toContain('--delete-remote ' + original);
	expect(await a.cli(first, 1, 'drop')).toContain('--confirm');

	await putDeck(first, name, title('다시 저장한 발표'));
	await a.cli(first, 0, 'save');
	const revised = await a.head(first);
	expect(revised).not.toBe(original);
	expect(await a.cli(first, 1, 'drop', '--confirm', confirmation(preview), '--delete-remote', original))
		.toContain('다시 확인');
	expect(await a.head(first)).toBe(revised);
	expect(await a.git(a.root, 'for-each-ref', 'refs/hub/trash')).toBe('');
	expect(await a.git(remote, 'rev-parse', ref)).toBe(original);

	const updated = await a.cli(first, 0, 'drop', '--preview');
	const count = await a.git(first, 'rev-list', '--count', initial + '..HEAD');
	expect(updated).toContain('미반영 커밋 ' + count + '개');
	const kept = await a.cli(first, 0, 'drop', '--confirm', confirmation(updated));
	expect(kept).toContain('공유 브랜치 삭제를 요청하지 않았습니다.');
	await expect(lstat(first)).rejects.toMatchObject({ code: 'ENOENT' });
	expect(await a.git(a.root, 'branch', '--list', name)).toBe('');
	expect(await a.git(remote, 'rev-parse', ref)).toBe(original);
	const archive = recovery(kept);
	expect(await a.cli(a.home, 0, 'restore')).toContain(archive.ref + ' ' + archive.commit);
	await a.cli(a.home, 0, 'restore', archive.ref, archive.commit);
	expect(await a.head(first)).toBe(archive.commit);
	await page.goto(a.url + '/w/forum/decks/forum/present');
	await expect(page.getByRole('heading', { name: '다시 저장한 발표' })).toBeVisible();
	await page.goto('about:blank');

	// A의 추적 커밋은 그대로인 동안 B가 같은 이름을 갱신한다. 원격 실패와 로컬 보관을 별도로 확인한다.
	const inspected = await a.cli(a.home, 0, 'drop', name, '--preview');
	expect(inspected).toContain('--delete-remote ' + original);
	await b.start(store);
	await b.cli(b.home, 0, 'sync');
	const second = await b.take(name);
	expect(await b.head(second)).toBe(original);
	await putDeck(second, name, title('다른 기기의 발표'));
	await b.cli(second, 0, 'share');
	const next = await b.head(second);
	expect(next).not.toBe(original);
	expect(await a.git(remote, 'rev-parse', ref)).toBe(next);
	expect(await a.cli(a.home, 1, 'drop', name, '--confirm', confirmation(inspected), '--delete-remote', original))
		.toContain('공유 브랜치 삭제를 확인하지 못했습니다.');
	expect(await a.git(remote, 'rev-parse', ref)).toBe(next);
	expect(await a.git(a.root, 'branch', '--list', name)).toBe('');
	const saved = await a.cli(a.home, 0, 'restore');
	expect(saved).toContain(archive.ref);
	const latest = recovery(saved);
	expect(latest.ref).not.toBe(archive.ref);
	expect(await a.git(a.root, 'rev-parse', latest.ref)).toBe(latest.commit);
	expect(await a.git(a.root, 'show', latest.ref + ':decks/forum/deck.json')).toBe(title('다시 저장한 발표').trim());

	const current = await b.cli(second, 0, 'drop', '--preview');
	expect(current).toContain('--delete-remote ' + next);
	const removed = await b.cli(second, 0, 'drop', '--confirm', confirmation(current), '--delete-remote', next);
	expect(removed).toContain('공유 브랜치 삭제 완료');
	expect(await b.git(remote, 'for-each-ref', '--format=%(refname) %(objectname)')).toBe('refs/heads/main ' + initial);
	const localCopy = recovery(removed);
	await b.cli(b.home, 0, 'restore', localCopy.ref, localCopy.commit);
	expect(await b.head(second)).toBe(localCopy.commit);
	await page.goto(b.url + '/w/forum/decks/forum/present');
	await expect(page.getByRole('heading', { name: '다른 기기의 발표' })).toBeVisible();
});

test.describe('원격 동기화를 설정하지 않은 기기', () => {
	test.use({ deviceScaleFactor: 3, reducedMotion: 'reduce' });

	test('보류를 푼 뒤 만료한 보관본과 그 매체만 지우고 다시 시작해도 같은 기록이 보인다', async ({ site, page }, info) => {
		info.setTimeout(120_000);
		const home = dirname(site.root);
		const store = join(home, 'media-store');
		await site.start(120_000);
		const active = await site.take('active');
		const past = await site.take('autumn');
		/** 기한이 같은 두 그림을 서로 다른 실험의 메타로만 참조한다. */
		async function add(root: string, label: string) {
			const bytes = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><title>' + label + '</title></svg>');
			const hash = sha256(bytes);
			const file = join(home, label + '.svg');
			await writeFile(file, bytes);
			expect(await site.command(root, 0, 'media', 'add', file)).toContain('media:' + hash);
			const path = objectAt(deviceMedia(site.root), hash);
			await utimes(path, 1000, 1000);
			return { bytes, hash, path, name: 'objects/' + hash.slice(0, 2) + '/' + hash };
		}
		const kept = await add(active.root, 'summer');
		const expired = await add(past.root, 'autumn');
		const remote = objectAt(store, expired.hash);
		await mkdir(dirname(remote), { recursive: true });
		await writeFile(remote, expired.bytes);
		await utimes(remote, 1000, 1000);

		const last = deck('가을 포럼');
		await writeFile(join(past.root, DECK_FILE), last);
		const preview = await site.command(past.root, 0, 'drop', '--preview');
		expect(preview).toContain('미저장 변경 1개');
		expect(preview).toContain(DECK_FILE);
		const archive = recovery(await site.command(past.root, 0, 'drop', '--confirm', confirmation(preview)));
		const archivedAt = Number(archive.ref.split('/').at(-1)?.split('-')[0]);
		expect(await site.observe(site.root, 'show', archive.ref + ':' + DECK_FILE)).toBe(last);
		expect(await site.observe(site.root, 'show', archive.ref + ':' + metaPath(expired.hash))).toContain(expired.hash);

		// 매체 추가가 끝나지 않은 채로 재시작한다. 이 동안 다른 실험에서 버린 보관본도 지울 수 없다.
		const commit = await site.head(active.root);
		const cursor = {
			branch: 'active', checkout: { repository: sha256(Buffer.from(join(site.root, '.git'))), commit },
			token: 'ab'.repeat(16)
		};
		await transfer(site.url, 'media-begin', cursor);
		expect(await site.command(active.root, 1, 'drop', '--preview')).toContain('매체 추가');
		await site.stop();
		const show = await page.context().newPage();
		const timed = await startCleanup(site.root, store);
		let entries: Deletion[];
		try {
			const until = Math.max(archivedAt + retention, Date.now()) + 2 * interval;
			// 보류 상태의 작업 사본은 새로 빌드하지 않는다. 별도 창의 라이브 발표에서 쓰는 세대를 추적한다.
			const presentation = '/decks/' + DECK + '/present';
			const activeUrl = timed.url + '/w/active' + presentation;
			expect((await show.request.get(activeUrl)).status()).toBe(503);
			const [source, response] = await Promise.all([
				show.waitForResponse((r) => new URL(r.url()).pathname.startsWith('/g/'), { timeout: 30_000 }),
				show.goto(timed.url + presentation)
			]);
			expect(response?.status()).toBe(200);
			expect(source.status()).toBe(200);
			await expect(show.getByRole('heading', { name: ORIGINAL_TITLE })).toBeVisible();
			const bytes = await source.body();
			await page.bringToFront();
			await checkHistory(page, timed.url, info, []);
			await expect.poll(Date.now, { timeout: retention + 5_000 }).toBeGreaterThan(until);
			expect(await history(timed.url)).toEqual([]);
			expect((await site.observe(site.root, 'rev-parse', archive.ref)).trim()).toBe(archive.commit);
			expect(await readFile(expired.path)).toEqual(expired.bytes);

			// 이미 연 대화창이 다음 자동 조회로 갱신되어야 한다.
			await page.keyboard.press('Enter');
			await expect(page.getByText('아직 삭제한 항목이 없습니다.')).toBeVisible();
			const release = Date.now();
			await transfer(timed.url, 'media-cancel', cursor);
			const table = page.getByRole('table', { name: '자동 정리 기록' });
			await expect(table.getByRole('row')).toHaveCount(3, { timeout: 30_000 });
			entries = await history(timed.url);
			expect(entries.map(({ category, name }) => [category, name]).sort()).toEqual([
				['media', expired.name], ['trash-ref', archive.ref]
			]);
			for (const { deletedAt } of entries) expect(Date.parse(deletedAt)).toBeGreaterThan(archivedAt + retention);
			await writeFile(info.outputPath('deletions.json'), JSON.stringify({
				archivedAt, retention, interval, release, entries, retained: kept.name, asset: new URL(source.url()).pathname
			}, null, 2));
			expect(await site.observe(site.root, 'for-each-ref', 'refs/hub/trash')).toBe('');
			await expect(lstat(expired.path)).rejects.toMatchObject({ code: 'ENOENT' });
			expect(await readFile(kept.path)).toEqual(kept.bytes);
			expect(await readFile(remote)).toEqual(expired.bytes);
			expect(await site.head(active.root)).toBe(commit);
			expect(await site.observe(active.root, 'show', 'HEAD:' + metaPath(kept.hash))).toContain(kept.hash);
			const held = await show.request.get(source.url());
			expect(held.status()).toBe(200);
			expect(await held.body()).toEqual(bytes);
			await expect(show.getByRole('heading', { name: ORIGINAL_TITLE })).toBeVisible();
			await show.goto(activeUrl);
			await expect(show.getByRole('heading', { name: ORIGINAL_TITLE })).toBeVisible();
		} finally {
			await cleanAll([
				() => show.close(), async () => { await page.goto('about:blank'); }, timed.close,
				() => writeFile(info.outputPath('cleanup-server.log'), timed.output())
			]);
		}

		await site.start(120_000);
		expect(await history(site.url)).toEqual(entries);
		await checkHistory(page, site.url, info, entries);
		expect(await site.command(home, 0, 'restore')).toContain('보관한 실험이 없습니다.');
		expect(await site.command(home, 1, 'restore', archive.ref, archive.commit)).toContain('거절');
		await expect(lstat(past.root)).rejects.toMatchObject({ code: 'ENOENT' });
	});
});
