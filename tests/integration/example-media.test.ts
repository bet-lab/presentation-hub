/** 새 예제를 독립된 Git 저장소로 설치하고 실제 허브와 명령을 통해 기기 바이트와 원문을 대조한다. */
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readFile, rmdir, symlink, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { readLibraryAt } from '../../src/apps/library.server.ts';
import { HUB_COMMAND_VERSION, HUB_COMMAND_VERSION_HEADER, HUB_DROP_PATH } from '../../src/slices/content-landing/index.server.ts';
import { measurePdf } from '../../src/slices/references/measure.server.ts';
import { extractPdf } from '../../src/slices/references/pdf.server.ts';
import { copyExampleContent, HUB, listFiles } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';
import { startHub } from '../helpers/hub.ts';
import { linkContent, run } from '../helpers/hub-commands.ts';
import { deviceMedia, metaPath, objectAt, sha256 } from '../helpers/media-add.ts';
import { collectedIds, item } from '../helpers/reference-commands.ts';

const hash = '247f1648798c7dc1d8ab16a48d00177025ddf70bb6c6cc7789185c4092671530';

/** 라이브와 사본의 HEAD, 사본 밖의 입력, 미리보기에서 확인한 보관 명령을 분리한다. */
async function example(upload?: { conflict: boolean }) {
	const { root: live, cleanup } = await copyExampleContent();
	const dir = dirname(live);
	onTestFinished(async () => {
		vi.unstubAllEnvs();
		await cleanup();
	});
	vi.stubEnv('HOME', dir);
	vi.stubEnv('XDG_CONFIG_HOME', dir);
	if (upload?.conflict) {
		const path = join(live, metaPath(hash));
		const meta = JSON.parse(await readFile(path, 'utf8'));
		await writeFile(path, JSON.stringify({ ...meta, size: 1 }));
	}
	const git = gitIn(live);
	await git('init', '-qb', 'main');
	await git('add', '-A');
	await git('commit', '-qm', '공개 예제');
	await linkContent(live);
	const hub = await startHub({ content: live, env: { HUB_AUTOSAVE_MS: '120000', pnpm_config_offline: 'true' } });
	onTestFinished(hub.close);
	vi.stubEnv('HUB_SERVER', hub.url);
	/** 이 시험의 서버만 지정하고 실패한 명령도 출력과 종료 코드를 돌려준다. */
	const command = (cwd: string, ...args: string[]) => run(process.execPath, [join(HUB, 'build/hub.js'), ...args], cwd);
	/** 성공해야 하는 명령은 서버 로그도 함께 대조할 수 있게 남긴다. */
	const cli = async (cwd: string, ...args: string[]) => {
		const result = await command(cwd, ...args);
		expect(result.code, result.output + hub.output()).toBe(0);
		return result.output;
	};
	if (!upload) await cli(dir, 'try', 'trial');
	const root = live + '.workspaces/trial';
	const trial = gitIn(root);
	/** 방금 확인한 토큰으로만 보관하고 목록에 실린 복원 대상을 고정한다. */
	const archive = async () => {
		const preview = await cli(dir, 'drop', 'trial', '--preview');
		const token = /--confirm ([0-9a-f]{64})/.exec(preview)?.[1];
		if (!token) throw new Error(preview);
		await cli(dir, 'drop', 'trial', '--confirm', token);
		const list = await cli(dir, 'restore');
		const match = /hub restore (\S+) ([0-9a-f]+)/.exec(list);
		if (!match) throw new Error(list);
		const [, ref, commit] = match;
		/** 같은 보관본을 다시 요청해 상태 코드와 응답을 직접 대조한다. */
		const restore = () => fetch(hub.url + HUB_DROP_PATH, {
			method: 'POST', headers: {
				origin: hub.url, 'content-type': 'application/json', [HUB_COMMAND_VERSION_HEADER]: HUB_COMMAND_VERSION
			},
			body: JSON.stringify({ action: 'restore', ref, commit })
		});
		return { ref, commit, restore };
	};
	return { root, dir, live, git, trial, cli, command, archive, url: hub.url, device: deviceMedia(live) };
}

/** 렌더러에 따라 PNG 바이트가 달라도 수집 전에 같은 쪽의 출처가 든 메타 여덟 개를 갖춘다. */
async function pageMetadata(root: string, pdf: string) {
	const deck = await item(root, 'deck-cellular-automata');
	if (deck.kind !== 'deck' || !deck.detail) throw new Error('예제 덱이 없습니다.');
	const rendered = await extractPdf(await readFile(pdf));
	const measured = await measurePdf(rendered);
	const expected = new Map<string, string>();
	for (const [i, page] of deck.detail.pages.entries()) {
		for (const [ref, bytes] of [[page.image, rendered.pngs[i]], [page.overlay, measured.overlays[i]]] as const) {
			if (!ref) throw new Error('예제 그림이 없습니다.');
			const raw = await readFile(join(root, metaPath(ref.slice(6))), 'utf8');
			const { source } = JSON.parse(raw);
			expect(source).toBeTruthy();
			const hash = sha256(bytes);
			const path = join(root, metaPath(hash));
			if (ref !== 'media:' + hash) {
				await mkdir(dirname(path), { recursive: true });
				await writeFile(path, JSON.stringify({ sha256: hash, size: bytes.length, type: 'image/png', source }), { flag: 'wx' });
			}
			expected.set('media:' + hash, await readFile(path, 'utf8'));
		}
	}
	expect(expected.size).toBe(8);
	return expected;
}

describe('공개 예제의 매체', { timeout: 120_000 }, () => {
	it('빈 기기에는 보관한 참고가 쓰는 것만 준비하고 동시에 두 번 복원해도 같은 작업 사본 하나만 연다', async () => {
		const { root, trial, live, device, git, archive } = await example();
		const before = await trial('rev-parse', 'HEAD^{tree}');
		const catalog = await readLibraryAt(root);
		if (!catalog.ok) throw new Error(JSON.stringify(catalog.issues));
		const hashes = [...new Set(catalog.value.hashes)].sort();
		expect(hashes).toHaveLength(15);
		const { ref, commit, restore } = await archive();
		const objects = join(device, 'objects');
		expect(await listFiles(objects)).toEqual([]);
		const results = await Promise.all([restore(), restore()]);
		expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
		expect(await trial('rev-parse', 'HEAD^{tree}')).toBe(before);
		expect(await trial('status', '--porcelain')).toBe('');
		expect(await listFiles(objects)).toEqual(hashes.map((h) => h.slice(0, 2) + '/' + h));
		for (const h of hashes) expect(sha256(await readFile(objectAt(device, h)))).toBe(h);
		expect((await git('rev-parse', ref)).trim()).toBe(commit);
		expect((await git('rev-parse', 'trial')).trim()).toBe(commit);
		expect((await git('worktree', 'list', '--porcelain')).split('worktree ' + root + '\n')).toHaveLength(2);
		expect(await git('status', '--porcelain')).toBe('');
		expect(await readLibraryAt(root)).toEqual(await readLibraryAt(live));
	});

	it('이미 열린 실험은 매체를 준비하기 전에 409로 거절하고 기기 사본과 브랜치를 건드리지 않는다', async () => {
		const { root, git, dir, cli, device, archive, url } = await example();
		const { restore, commit } = await archive();
		// 관리 밖 브랜치와 폴더도 먼저 만든 쪽의 것이다.
		await git('branch', 'trial', 'main');
		expect((await restore()).status).toBe(409);
		expect(await listFiles(device)).toEqual([]);
		await git('branch', '-d', 'trial');
		await mkdir(root);
		expect((await restore()).status).toBe(409);
		expect(await listFiles(device)).toEqual([]);
		await rmdir(root);
		await cli(dir, 'try', 'trial');
		const refs = await git('show-ref');
		const file = objectAt(device, hash);
		for (const damaged of [false, true]) {
			if (damaged) {
				await mkdir(dirname(file), { recursive: true });
				await writeFile(file, '기존 손상본');
			}
			const before = await listFiles(device);
			const response = await restore();
			expect(response.status).toBe(409);
			expect(await response.json()).toMatchObject({ code: 'exists', message: expect.stringContaining('hub status') });
			// 브라우저는 새로 읽은 목록의 태그와 보관 ID로 같은 실험을 복원한다.
			const api = url + '/api/experiments';
			const catalog = await fetch(api);
			expect(catalog.status).toBe(200);
			const tag = catalog.headers.get('etag');
			const [entry] = (await catalog.json()).archives;
			expect(entry).toMatchObject({ name: 'trial', commit });
			if (!tag) throw new Error('보관 목록에 태그가 없습니다.');
			const browser = await fetch(api, {
				method: 'POST', headers: {
					origin: url, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json', 'if-match': tag
				}, body: JSON.stringify({ action: 'restore', archive: entry.id })
			});
			expect(browser.status).toBe(409);
			const raw = await browser.text();
			expect(JSON.parse(raw)).toEqual({ message: expect.stringMatching(/trial.*hub status/) });
			expect.soft(raw).not.toContain(dir);
			expect.soft(raw).not.toContain('.workspaces');
			expect(await listFiles(device)).toEqual(before);
			if (damaged) expect(await readFile(file, 'utf8')).toBe('기존 손상본');
			expect(await git('show-ref')).toBe(refs);
			expect(await gitIn(root)('status', '--porcelain')).toBe('');
		}
	});

	it('기기 매체 폴더가 링크이면 개별 매체가 아닌 폴더를 안내하고 링크 바깥에 쓰지 않는다', async () => {
		const { root, git, dir, device, archive } = await example();
		const { restore } = await archive();
		const refs = await git('show-ref');
		const other = join(dir, 'outside');
		await mkdir(other);
		await mkdir(dirname(device), { recursive: true });
		await symlink(other, device);
		const response = await restore();
		expect(response.status).toBe(422);
		expect(await response.json()).toEqual({
			state: 'rejected', code: 'library', message: '보관본의 저장소와 기기 매체 폴더를 확인한 뒤 다시 실행하세요.'
		});
		expect(await listFiles(other)).toEqual([]);
		expect(existsSync(root)).toBe(false);
		expect(await git('show-ref')).toBe(refs);
	});

	it('참고가 쓰는 메타에 임의의 칸이 있으면 재등록과 복원을 거절하고 원문과 보관본을 보존한다', async () => {
		const { root, dir, git, command, cli, trial, device, archive } = await example();
		const path = join(root, metaPath(hash));
		const raw = '{"note":"기록",' + (await readFile(path, 'utf8')).slice(1);
		await writeFile(path, raw);
		await cli(root, 'save');
		const head = await trial('rev-parse', 'HEAD');
		const source = join(dir, 'copy.png');
		await copyFile(objectAt(join(root, 'media'), hash), source);
		const added = await command(root, 'media', 'add', source);
		expect(added.code).toBe(1);
		expect(added.output).toContain('메타');
		expect(added.output).not.toContain('같은 파일로 hub media add');
		expect(await trial('rev-parse', 'HEAD')).toBe(head);
		expect(await readFile(path, 'utf8')).toBe(raw);
		const { ref, commit, restore } = await archive();
		const response = await restore();
		expect(response.status).toBe(422);
		expect(await response.json()).toMatchObject({ code: 'library', message: expect.stringContaining('media:' + hash) });
		expect(await git('show', ref + ':' + metaPath(hash))).toBe(raw);
		expect((await git('rev-parse', ref)).trim()).toBe(commit);
		expect(await git('branch', '--list', 'trial')).toBe('');
		expect(existsSync(root)).toBe(false);
		expect(await listFiles(device)).toEqual([]);
	});

	it.each([false, true])('덱 편집과 애셋 업로드 모두 출처가 있는 예제 PNG의 원문을 지킨다 (메타 충돌 %s)', async (conflict) => {
		const { live, url, git } = await example({ conflict });
		const bytes = await readFile(objectAt(join(live, 'media'), hash));
		const path = join(live, metaPath(hash));
		const before = await readFile(path);
		expect(JSON.parse(before.toString()).source).toBeTruthy();
		const initial = await git('rev-parse', 'HEAD');
		const deck = '/api/decks/demo';
		const asset = '/api/assets/asset-reused';
		const current = await fetch(url + deck);
		const original = await current.json();
		const segment = {
			id: 'photo-reused', scene: 'full-image', sceneVersion: 3, seed: 1,
			props: { image: 'media:' + hash, caption: '그림', fit: 'fill', zoom: 1, centerX: 0.5, centerY: 0.5 }, beats: []
		};
		/** 각 요청에서 조각을 먼저 보내고 서버가 발급한 키로만 저장한다. */
		async function save(endpoint: string, condition: Record<string, string>, value: object) {
			const stage = await fetch(url + endpoint + '/media', {
				method: 'POST', headers: {
					origin: url, ...condition, 'content-type': 'application/octet-stream', 'x-file-name': 'copy.png',
					'content-range': 'bytes 0-' + (bytes.length - 1) + '/' + bytes.length, 'x-file-sha256': hash
				}, body: bytes
			});
			expect(stage.status).toBe(204);
			const key = stage.headers.get('x-deck-media');
			if (!key) throw new Error('업로드 키가 없습니다.');
			const response = await fetch(url + endpoint, {
				method: endpoint === deck ? 'PUT' : 'POST', headers: {
					origin: url, ...condition, 'content-type': 'application/json', 'x-deck-media': key,
					...(endpoint === deck && { 'x-deck-operations': 'setProps' })
				}, body: JSON.stringify(value, null, '\t') + '\n'
			});
			expect(await readFile(path)).toEqual(before);
			expect(Buffer.from(await git('show', 'HEAD:' + metaPath(hash)))).toEqual(before);
			return response.status;
		}
		const saved = await save(deck, { 'if-match': current.headers.get('etag') ?? '' }, {
			...original, segments: [...original.segments, segment]
		});
		const uploaded = await save(asset, { 'if-none-match': '*' }, { title: '다시 넣은 그림', source: '예제', rights: '공개' });
		expect([saved, uploaded]).toEqual(conflict ? [422, 422] : [204, 201]);
		if (conflict) expect(await git('rev-parse', 'HEAD')).toBe(initial);
		else {
			expect((await fetch(url + deck).then((response) => response.json())).segments).toContainEqual(segment);
			expect(await item(live, 'asset-reused')).toMatchObject({ title: '다시 넣은 그림' });
		}
		expect(await git('status', '--porcelain')).toBe('');
	});

	it.each(['기기 손상', '보관본 손상', '보관본 누락', '형식 불일치', '크기 불일치'])(
		'%s 때 라이브로 대신하지 않고 복구할 해시를 알리며 보관본과 기존 바이트를 지킨다', async (problem) => {
			const { root, git, live, archive, device, cli, dir } = await example();
			const head = await git('rev-parse', 'main');
			const source = objectAt(join(root, 'media'), hash);
			const bytes = await readFile(source);
			const damaged = Buffer.from(bytes);
			damaged[damaged.length - 1] ^= 1;
			const file = objectAt(device, hash);
			await mkdir(dirname(file), { recursive: true });
			if (problem === '기기 손상') await writeFile(file, damaged);
			if (problem === '보관본 손상') await writeFile(source, damaged);
			if (problem === '보관본 누락') await unlink(source);
			if (problem.endsWith('불일치')) {
				const path = join(root, metaPath(hash));
				const meta = JSON.parse(await readFile(path, 'utf8'));
				await writeFile(path, JSON.stringify({ ...meta, ...(problem === '형식 불일치' ? { type: 'image/jpeg' } : { size: 1 }) }));
			}
			const { ref, commit, restore } = await archive();
			const response = await restore();
			expect(response.status).toBe(422);
			expect(await response.json()).toMatchObject({ code: 'library', message: expect.stringContaining(hash) });
			expect(await git('branch', '--list', 'trial')).toBe('');
			expect(existsSync(root)).toBe(false);
			expect((await git('rev-parse', ref)).trim()).toBe(commit);
			expect(await git('rev-parse', 'main')).toBe(head);
			expect(await readFile(objectAt(join(live, 'media'), hash))).toEqual(bytes);
			if (problem === '기기 손상') expect(await readFile(file)).toEqual(damaged);
			else expect(existsSync(file)).toBe(false);
			if (!problem.endsWith('불일치')) {
				await writeFile(file, bytes);
				await cli(dir, 'restore', ref, commit);
				expect((await git('rev-parse', 'trial')).trim()).toBe(commit);
			}
		}
	);

	it('PNG 재등록·검사·복원·반영은 메타 원문과 출처를 보존하고 충돌은 중단과 구별한다', async () => {
		const { dir, root, live, cli, command, trial, device, archive } = await example();
		const source = join(dir, 'copy.png');
		await copyFile(objectAt(join(root, 'media'), hash), source);
		const path = join(root, metaPath(hash));
		const meta = JSON.parse(await readFile(path, 'utf8'));
		expect(meta.source).toBeTruthy();
		const raw = ' '.repeat(600) + JSON.stringify({ source: meta.source, ...meta }, null, 2) + '\r\n';
		await writeFile(path, raw);
		await cli(root, 'save');
		const before = await trial('rev-parse', 'HEAD');
		expect(await cli(root, 'media', 'add', source)).toContain('media:' + hash);
		await cli(root, 'check');
		const saved = await trial('rev-parse', 'HEAD');
		await cli(root, 'media', 'add', source);
		expect(await trial('rev-parse', 'HEAD')).toBe(saved);
		expect(await trial('diff', '--name-only', '--diff-filter=MD', before.trim(), 'HEAD')).toBe('');
		expect(await readFile(path, 'utf8')).toBe(raw);
		const bytes = await readFile(source);
		const file = objectAt(device, hash);
		expect(await readFile(file)).toEqual(bytes);
		const damaged = Buffer.alloc(bytes.length);
		await writeFile(file, damaged);
		const failed = await command(root, 'media', 'add', source);
		expect(failed.code).toBe(1);
		expect(failed.output).toContain(hash);
		expect(failed.output).not.toContain('같은 파일로 hub media add');
		expect(await readFile(file)).toEqual(damaged);
		await writeFile(file, bytes);
		for (const key of ['sha256', 'size', 'type']) {
			const conflict = JSON.stringify({ ...meta, [key]: null });
			await writeFile(path, conflict);
			const failure = await command(root, 'media', 'add', source);
			expect(failure.code).toBe(1);
			expect(failure.output).toContain(key);
			expect(failure.output).not.toContain('같은 파일로 hub media add');
			expect(await readFile(path, 'utf8')).toBe(conflict);
		}
		expect(await trial('rev-parse', 'HEAD')).toBe(saved);
		// 다시 넣은 매체에도 보관본의 등록 검사를 적용한다.
		await writeFile(path, raw);
		await unlink(file);
		const { ref, commit } = await archive();
		await cli(dir, 'restore', ref, commit);
		expect(await readFile(file)).toEqual(bytes);
		expect(await readFile(path, 'utf8')).toBe(raw);
		await cli(dir, 'try', 'trial');
		await cli(root, 'check');
		await cli(root, 'land');
		expect(await readFile(join(live, metaPath(hash)), 'utf8')).toBe(raw);
	});

	it('공개 PDF 수집과 재측정은 쪽 그림과 계측선 그림 여덟 개의 출처·원문과 수동 평가를 지킨다', async () => {
		const { root, dir, trial, cli } = await example();
		const source = join(dir, 'copy.pdf');
		await copyFile(join(HUB, 'scripts/examples/library/cellular-automata.pdf'), source);
		const expected = await pageMetadata(root, source);
		if (await trial('status', '--porcelain')) await cli(root, 'save');
		/** 새 PDF와 보관한 원본 모두 실제 명령이 돌려준 항목 id로 확인한다. */
		const collect = async (...args: string[]) => {
			const result = await run('pnpm', ['--dir', HUB, 'ref:deck', ...args], root);
			expect(result.code, result.output).toBe(0);
			return collectedIds(result.output)[0];
		};
		const id = await collect(source);
		const deck = await item(root, id);
		if (deck.kind !== 'deck' || !deck.detail?.pdf) throw new Error('수집한 PDF가 없습니다.');
		const path = join(root, 'library/items', id + '.json');
		const edits = { favorite: true, marks: { like: true, note: '판정' }, notes: '메모' };
		const pages = deck.detail.pages.map((page) => ({ ...page, text: '다시 잴 글', note: '쪽 메모' }));
		await writeFile(path, JSON.stringify({ ...deck, ...edits, detail: { ...deck.detail, pages } }));
		await cli(root, 'save');
		await unlink(source);
		expect(await collect('--item', id)).toBe(id);
		const measured = await item(root, id);
		expect(measured).toMatchObject({ ...edits, detail: {
			pages: deck.detail.pages.map((page) => ({ ...page, note: '쪽 메모' }))
		} });
		const images = deck.detail.pages.flatMap((page) => [page.image, page.overlay]);
		expect(new Set(images).size).toBe(8);
		for (const ref of images) {
			if (!ref) throw new Error('계측선 그림이 없습니다.');
			expect(await readFile(join(root, metaPath(ref.slice(6))), 'utf8')).toBe(expected.get(ref));
		}
		const head = await trial('rev-parse', 'HEAD');
		expect(await collect('--item', id)).toBe(id);
		expect(await trial('rev-parse', 'HEAD')).toBe(head);
		expect(await trial('status', '--porcelain')).toBe('');
	});
});
