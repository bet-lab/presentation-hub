/** 새 예제를 독립된 Git 저장소로 설치하고 실제 허브와 명령을 통해 기기 바이트와 원문을 대조한다. */
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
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
async function example() {
	const { root: live, cleanup } = await copyExampleContent();
	const dir = dirname(live);
	onTestFinished(async () => {
		vi.unstubAllEnvs();
		await cleanup();
	});
	vi.stubEnv('HOME', dir);
	vi.stubEnv('XDG_CONFIG_HOME', dir);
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
	await cli(dir, 'try', 'trial');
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
	return { root, dir, live, git, trial, cli, command, archive, device: deviceMedia(live) };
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
		expect(hashes).toHaveLength(13);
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

	it('PNG 재등록은 메타 원문과 추가 필드를 보존한다. 충돌은 중단 재시도로 안내하지 않는다', async () => {
		const { dir, root, cli, command, trial, device, archive } = await example();
		const source = join(dir, 'copy.png');
		await copyFile(objectAt(join(root, 'media'), hash), source);
		const path = join(root, metaPath(hash));
		const meta = JSON.parse(await readFile(path, 'utf8'));
		expect(meta.source).toBeTruthy();
		const raw = JSON.stringify({ note: { memo: '기존 기록'.repeat(200) }, ...meta }, null, 2) + '\r\n';
		await writeFile(path, raw);
		await cli(root, 'save');
		const before = await trial('rev-parse', 'HEAD');
		expect(await cli(root, 'media', 'add', source)).toContain('media:' + hash);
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
		// 다시 넣은 매체에도 보관본의 등록 검사를 적용한다. 추가 칸 때문에 원본을 빠뜨리면 안 된다.
		await writeFile(path, raw);
		await unlink(file);
		const { ref, commit } = await archive();
		await cli(dir, 'restore', ref, commit);
		expect(await readFile(file)).toEqual(bytes);
		expect(await readFile(path, 'utf8')).toBe(raw);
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
