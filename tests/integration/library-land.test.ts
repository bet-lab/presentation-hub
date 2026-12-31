/** 빌드한 허브와 CLI를 일회용 Git 기기 둘과 빈 매체 저장소에서 실행한다. */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { cp, mkdir, readFile, symlink, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { readLibrary, readLibraryAt, readLibraryFolder } from '../../src/apps/library.server.ts';
import { bindCheckout } from '../../src/slices/content-landing/checkout.server.ts';
import { readLibraryFiles } from '../../src/slices/content-landing/committed-files.server.ts';
import {
	HUB_COMMAND_VERSION, HUB_COMMAND_VERSION_HEADER, HUB_DROP_PATH, readDropCommandResponse
} from '../../src/slices/content-landing/index.server.ts';
import { FIXTURE_CONTENT, HUB } from '../helpers/build.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { hubCheck, linkContent, run } from '../helpers/hub-commands.ts';
import { PROBE_IMAGE } from '../helpers/media.ts';
import { syncRepos } from '../helpers/sync-repos.ts';

const itemPath = 'library/items/deck-paper.json';
const setPath = 'library/sets/paper.json';
const statementPath = 'library/statements/quiet.json';
const collected = { at: '2026-12-22T00:00:00Z', how: '직접 제작' };
const item = {
	v: 1, kind: 'deck', id: 'deck-paper', title: '도입', collected, tags: [], rights: { note: '직접 제작' },
	media: [PROBE_IMAGE], detail: { pages: [{ image: PROBE_IMAGE }] }, marks: { like: true, note: '평가 원문' }
};
const group = {
	v: 1, id: 'paper', name: '도입', about: [], members: [{ item: item.id, piece: 'page-1' }], created: collected
};
const statement = { v: 1, id: 'quiet', text: '여백을 넓게', basis: 'guess', scope: group.id, state: 'open' };
const original = PROBE_IMAGE.slice(6);
const object = (hash: string) => join('objects', hash.slice(0, 2), hash);
const meta = (hash: string) => join('media/meta', hash.slice(0, 2), hash + '.json');
const device = (root: string, hash: string) => join(root, '.git/hub/media', object(hash));

/** 작업 사본에 일반 파일 하나를 넣는다. */
async function put(root: string, path: string, data: string | Buffer) {
	const file = join(root, path);
	await mkdir(dirname(file), { recursive: true });
	await writeFile(file, data);
}

/** 허브가 보내는 동기화만 사용하고 시험 도중 타이머가 다음 회차를 시작하지 않게 한다. */
async function machine(repos: Awaited<ReturnType<typeof syncRepos>>, content: string) {
	const hub = await startHub({ content, env: {
		HUB_SYNC_REMOTE: 'origin', HUB_MEDIA_STORE: repos.store, HUB_AUTOSAVE_MS: '120000',
		HUB_SYNC_INTERVAL_MS: '120000', HUB_SYNC_QUIET_MS: '120000', pnpm_config_offline: 'true'
	} });
	repos.close.push(hub.close);
	return hub;
}

/** 저장소 외부에서 호출하는 명령과 작업 사본에서 호출하는 명령의 실제 종료 코드를 대조한다. */
async function cli(hub: Hub, cwd: string, code: number, ...args: string[]) {
	const result = await run(process.execPath, [join(HUB, 'build/hub.js'), '--server', hub.url, ...args], cwd);
	expect(result.code, result.output + hub.output()).toBe(code);
	return result.output;
}

/** 미리보기와 같은 사본만 보관한다. 복원할 때는 서버가 돌려준 ref와 전체 커밋을 다시 지정한다. */
async function archive(hub: Hub, name: string) {
	const request = async (body: object) => {
		const response = await fetch(hub.url + HUB_DROP_PATH, {
			method: 'POST', headers: {
				origin: hub.url, 'content-type': 'application/json', [HUB_COMMAND_VERSION_HEADER]: HUB_COMMAND_VERSION
			},
			body: JSON.stringify({ ...body, name, checkout: null })
		});
		return readDropCommandResponse(await response.json());
	};
	const preview = await request({ action: 'preview' });
	if (preview?.state !== 'preview') throw new Error(JSON.stringify(preview) + hub.output());
	const result = await request({ action: 'drop', token: preview.preview.token, remote: null });
	if (result?.state !== 'dropped') throw new Error(JSON.stringify(result) + hub.output());
	return result.archive;
}

/** 거절 전후의 라이브 HEAD와 인덱스, 실제 파일, 게시한 세대가 모두 같아야 한다. */
async function live(hub: Hub, { a, first }: Awaited<ReturnType<typeof syncRepos>>) {
	const response = await fetch(hub.url + '/decks.json');
	expect(response.status, hub.output()).toBe(200);
	const { generation } = await response.json();
	expect(generation).toMatch(/^[0-9a-f]{16}$/);
	return {
		head: await a('rev-parse', 'HEAD'), index: await a('ls-files', '-s'), generation,
		files: await Promise.all([itemPath, setPath, statementPath, 'article.txt'].map(async (name) =>
			existsSync(join(first, name)) ? readFile(join(first, name), 'utf8') : null))
	};
}

/** 원본, 같은 역할의 서로 다른 두 판과 사용하지 않는 등록분을 기기에만 둔다. */
async function media(first: string, draft: string) {
	const png = await readFile(join(FIXTURE_CONTENT, 'media', object(original)));
	/** 실제 바이트에서 해시와 메타를 계산한다. Git에는 메타만 넣는다. */
	async function register(bytes: Buffer, type: string) {
		const sha256 = createHash('sha256').update(bytes).digest('hex');
		await put(first, join('.git/hub/media', object(sha256)), bytes);
		await put(draft, meta(sha256), JSON.stringify({ sha256, type, size: bytes.length }));
		return sha256;
	}
	expect(await register(png, 'image/png')).toBe(original);
	const older = await register(await sharp(png).webp({ quality: 60 }).toBuffer(), 'image/webp');
	const newer = await register(await sharp(png).webp({ lossless: true }).toBuffer(), 'image/webp');
	expect(older).not.toBe(newer);
	await put(draft, `media/derived/${original}/webp.v1.${older}.json`, '{}\n');
	await put(draft, `media/derived/${original}/webp.v2.${newer}.json`, '{}\n');
	const spare = await register(await sharp(png).resize(4, 4).png().toBuffer(), 'image/png');
	return { older, newer, spare };
}

describe('참고 라이브러리의 고정 판', { timeout: 120_000 }, () => {
	it('일괄 읽기는 작업 파일·인덱스·HEAD가 달라져도 지정한 판의 원문만 돌려준다. 파일 읽기는 링크를 거절한다', async () => {
		const { a, first, base } = await syncRepos();
		const site = await bindCheckout({ root: first, branch: 'main', commonDir: join(first, '.git') });
		// 첫 커밋의 뼈대에는 빈 폴더를 지키는 파일과 흡수하기 전의 자료가 있다. 그 자료는 읽지 않는다.
		const keep = 'library/items/.gitkeep';
		expect((await readLibraryFiles(site, base)).map(({ path }) => path)).toEqual([keep]);
		const raw = JSON.stringify(item, null, 2) + '\n';
		await put(first, itemPath, raw);
		expect(await readLibraryFolder(relative(process.cwd(), first))).toEqual({
			ok: true, value: [{ path: itemPath, bytes: Buffer.from(raw) }]
		});
		await put(first, setPath, JSON.stringify(group));
		await a('add', 'library');
		await a('commit', '-qm', '목록');
		const head = (await a('rev-parse', 'HEAD')).trim();
		await put(first, itemPath, '변경');
		await a('commit', '-qam', '다음 판');
		await put(first, itemPath, '인덱스');
		await a('add', itemPath);
		await put(first, itemPath, '작업 파일');
		const files = await readLibraryFiles(site, head);
		expect(files.map(({ path }) => path)).toEqual([keep, itemPath, setPath]);
		expect(files[1].bytes).toEqual(Buffer.from(raw));
		expect(readLibrary(files).ok).toBe(true);
		await expect(readLibraryFiles(site, 'HEAD')).rejects.toThrow();
		await expect(readLibraryFiles(site, (await a('rev-parse', 'HEAD^{tree}')).trim())).rejects.toThrow();
		await unlink(join(first, itemPath));
		await symlink('../../article.txt', join(first, itemPath));
		expect(await readLibraryFolder(first)).toMatchObject({ ok: false, issues: [{ file: itemPath }] });
	});

	it('작업 폴더 검사도 묶음의 조각과 항목 원본 누락을 진단하고 고치면 통과한다', async () => {
		const { first } = await syncRepos();
		await put(first, 'tsconfig.json', '{}');
		await linkContent(first);
		await put(first, itemPath, JSON.stringify(item));
		await put(first, setPath, JSON.stringify({ ...group, members: [{ item: item.id, piece: 'page-2' }] }));
		const invalid = await hubCheck(first);
		expect(invalid.code).toBe(1);
		expect(invalid.output).toContain(setPath + '#/members/0/piece');
		await put(first, setPath, JSON.stringify(group));
		const missing = await hubCheck(first);
		expect(missing.code).toBe(1);
		expect(missing.output).toContain(itemPath + '#/media/0');
		await media(first, first);
		const fixed = await hubCheck(first);
		expect(fixed.code, fixed.output).toBe(0);
	});

	it('같은 원본을 쓰는 덱과 항목에 바이트·메타 누락과 관계 손상을 구분해 알린다', async () => {
		const { first } = await syncRepos();
		await put(first, 'tsconfig.json', '{}');
		await linkContent(first);
		const { older, spare } = await media(first, first);
		await put(first, itemPath, JSON.stringify({ ...item, media: [PROBE_IMAGE, 'media:' + spare] }));
		await putDeck(first, 'talk', deckJson({ id: 'talk', title: '발표', segments: [{
			id: 'cover', scene: 'full-image', sceneVersion: 1, seed: 1,
			props: { image: PROBE_IMAGE, second: 'media:' + spare }, beats: []
		}] }));
		await unlink(join(first, meta(spare)));
		await unlink(device(first, older));
		const missing = await hubCheck(first);
		expect(missing.code, missing.output).toBe(1);
		expect(missing.output).toContain(`[media-meta-missing] 덱 talk 구간 cover: media:${spare} 의 메타 파일이 이 내용 폴더에 없다`);
		expect(missing.output).toContain(`[media-derived-missing] 덱 talk 구간 cover: ${PROBE_IMAGE} 의 파생본(webp)의 바이트가 이 기기에 없다.`);
		expect(missing.output).toContain(`[media-derived-missing] ${itemPath}#/media/0`);
		expect(missing.output).toContain(`[media-meta-missing] ${itemPath}#/media/1`);
		expect(missing.output).toContain('매체 검사: 실패(찾은 것 4건)');

		await put(first, meta(spare), '{}');
		await put(first, `media/derived/${original}/webp.v1.${older}.json`, '잘못된 관계');
		const damaged = await hubCheck(first);
		expect(damaged.code, damaged.output).toBe(1);
		expect(damaged.output).not.toContain('바이트가 이 기기에 없다');
		expect(damaged.output).toContain(`[media-metadata-invalid] ${itemPath}#/media/0`);
		expect(damaged.output).toContain(`[media-metadata-invalid] ${itemPath}#/media/1`);
		expect(damaged.output).toContain('매체 검사: 실패(찾은 것 4건)');
	});

	it('항목만 쓰는 원본과 뒷순위 파생본의 누락·같은 길이 훼손은 반영되지 않는다. 복원 후에만 게시하고 JSON은 내주지 않는다', async () => {
		const repos = await syncRepos();
		const { first, dir } = repos;
		const hub = await machine(repos, first);
		await cli(hub, dir, 0, 'try', 'paper');
		const draft = join(first + '.workspaces', 'paper');
		const before = await live(hub, repos);
		await put(draft, itemPath, JSON.stringify(item));
		await put(draft, setPath, JSON.stringify({ ...group, members: [{ item: 'site-missing' }] }));
		expect(await cli(hub, draft, 1, 'check')).toContain(setPath + '#/members/0/item');
		expect(await cli(hub, draft, 1, 'land')).toContain(setPath + '#/members/0/item');
		expect(await live(hub, repos)).toEqual(before);
		await put(draft, setPath, JSON.stringify(group));
		const { older } = await media(first, draft);
		for (const sha of [original, older]) {
			const file = device(first, sha);
			const bytes = await readFile(file);
			await unlink(file);
			expect(await cli(hub, draft, 1, 'land')).toContain(itemPath + '#/media/0');
			expect(await live(hub, repos)).toEqual(before);
			const corrupt = Buffer.from(bytes);
			corrupt[corrupt.length - 1] ^= 1;
			await writeFile(file, corrupt);
			expect(await cli(hub, draft, 1, 'land')).toContain(itemPath + '#/media/0');
			expect(await live(hub, repos)).toEqual(before);
			await writeFile(file, bytes);
		}
		await cli(hub, draft, 0, 'check');
		await cli(hub, draft, 0, 'land');
		const after = await live(hub, repos);
		expect(after.head).not.toBe(before.head);
		expect(after.files[0]).toBe(JSON.stringify(item));
		for (const path of ['/' + itemPath, '/w/paper/' + itemPath, '/' + setPath]) {
			const response = await fetch(hub.url + path);
			expect(response.status).toBe(404);
			expect(await response.text()).not.toContain('평가 원문');
		}
	});

	it('각자 유효한 두 실험을 합친 뒤 사라진 묶음이 진술의 범위라면 라이브와 세대를 보존한다', async () => {
		const repos = await syncRepos();
		const { first, dir, a } = repos;
		await put(first, setPath, JSON.stringify({ ...group, members: [] }));
		await a('add', 'library');
		await a('commit', '-qm', '공통 묶음');
		const hub = await machine(repos, first);
		for (const branch of ['scope', 'drop-set']) await cli(hub, dir, 0, 'try', branch);
		const add = join(first + '.workspaces', 'scope');
		const drop = join(first + '.workspaces', 'drop-set');
		await put(add, statementPath, JSON.stringify(statement));
		await cli(hub, add, 0, 'check');
		await unlink(join(drop, setPath));
		await cli(hub, drop, 0, 'land');
		const before = await live(hub, repos);
		expect(await cli(hub, add, 1, 'land')).toContain(statementPath + '#/scope');
		expect(await live(hub, repos)).toEqual(before);
	});

	it('잘못된 묶음은 공유·반영하거나 추적 커밋에서 열 수 없고, 버린 뒤에는 원문대로 되살려 고칠 수 있다', async () => {
		const repos = await syncRepos();
		const { first, dir, a, bare } = repos;
		const hub = await machine(repos, first);
		const name = 'missing';
		const draft = join(first + '.workspaces', name);
		const before = await live(hub, repos);
		await cli(hub, dir, 0, 'try', name);
		const raw = JSON.stringify(group);
		await put(draft, setPath, raw);
		const invalid = await fetch(hub.url + '/api/w/' + name + '/library');
		expect(invalid.status).toBe(422);
		expect(await cli(hub, draft, 1, 'check')).toContain(setPath + '#/members/0/item');
		expect(await cli(hub, draft, 1, 'share')).toContain('metadata');
		expect(await bare('branch', '--list', name)).toBe('');
		expect(await cli(hub, draft, 1, 'land')).toContain(setPath + '#/members/0/item');
		const { ref, commit } = await archive(hub, name);
		expect(await a('show', commit + ':' + setPath)).toBe(raw);
		await a('update-ref', 'refs/remotes/origin/' + name, commit);
		expect(await cli(hub, dir, 1, 'try', name)).toContain('공유 실험');
		expect(await a('branch', '--list', name)).toBe('');
		expect(existsSync(draft)).toBe(false);
		await a('update-ref', '-d', 'refs/remotes/origin/' + name);
		await cli(hub, dir, 0, 'restore', ref, commit);
		await cli(hub, dir, 0, 'try', name);
		expect(await readFile(join(draft, setPath), 'utf8')).toBe(raw);
		expect(await cli(hub, draft, 1, 'check')).toContain(setPath + '#/members/0/item');
		expect(await live(hub, repos)).toEqual(before);
		await put(draft, itemPath, JSON.stringify(item));
		expect(await cli(hub, draft, 1, 'check')).toContain(original);
		const again = await archive(hub, name);
		await cli(hub, dir, 0, 'restore', again.ref, again.commit);
		await cli(hub, dir, 0, 'try', name);
		await media(first, draft);
		await cli(hub, draft, 0, 'land');
		expect(await a('show', 'main:' + setPath)).toBe(raw);
	});

	it('동기화로 받은 원본과 두 판의 파생본은 복원할 때만 같은 저장소에 준비하고 미사용 등록분은 빼 둔다', async () => {
		const repos = await syncRepos();
		const { first, second, dir, a, b } = repos;
		for (const folder of ['library', 'media']) {
			await cp(join(HUB, 'examples/content', folder), join(first, folder), { recursive: true });
		}
		const example = await readLibraryAt(first);
		if (!example.ok) throw new Error(JSON.stringify(example.issues));
		const references = [...new Set(example.value.hashes)];
		expect(references).toHaveLength(15);
		await put(first, itemPath, JSON.stringify(item));
		const { older, newer, spare } = await media(first, first);
		const hashes = [original, older, newer, spare];
		for (const hash of hashes) {
			await put(first, join('media', object(hash)), await readFile(device(first, hash)));
			await unlink(device(first, hash));
		}
		await a('add', 'library', 'media');
		await a('commit', '-qm', '참고와 함께 담은 원본과 파생본');
		const sender = await machine(repos, first);
		await cli(sender, dir, 0, 'sync');
		const receiver = await machine(repos, second);
		await cli(receiver, dir, 0, 'sync');
		expect(await b('rev-parse', 'HEAD')).toBe(await a('rev-parse', 'HEAD'));
		await cli(receiver, dir, 0, 'try', 'copies');
		// 새 실험에는 편집 설정을 넣은 첫 커밋이 생길 수 있다. 보관 직전의 트리로 대조한다.
		const before = await b('rev-parse', 'copies^{tree}');
		const { ref, commit } = await archive(receiver, 'copies');
		for (const hash of [...references, ...hashes]) expect(existsSync(device(second, hash))).toBe(false);
		await cli(receiver, dir, 0, 'restore', ref, commit);
		for (const hash of [...references, original, older, newer]) {
			expect(await readFile(device(second, hash))).toEqual(await readFile(join(first, 'media', object(hash))));
			expect(existsSync(device(first, hash))).toBe(false);
		}
		expect(existsSync(device(second, spare))).toBe(false);
		expect((await b('rev-parse', 'copies')).trim()).toBe(commit);
		expect(await b('rev-parse', 'copies^{tree}')).toBe(before);
		expect(await b('rev-parse', 'main')).toBe(await a('rev-parse', 'main'));
	});

	it('보관한 판의 파생본이 훼손되면 복원을 멈춘다. 원문을 되돌리면 같은 커밋을 허브 소유로 연다', async () => {
		const repos = await syncRepos();
		const { first, dir, a } = repos;
		const hub = await machine(repos, first);
		const name = 'restore-media';
		const draft = join(first + '.workspaces', name);
		await cli(hub, dir, 0, 'try', name);
		await put(draft, itemPath, JSON.stringify(item));
		const { older } = await media(first, draft);
		const { ref, commit } = await archive(hub, name);
		const file = device(first, older);
		const originalBytes = await readFile(file);
		await writeFile(file, Buffer.alloc(originalBytes.length));
		expect(await cli(hub, dir, 1, 'restore', ref, commit)).toContain('기기 매체');
		expect(await a('branch', '--list', name)).toBe('');
		expect(existsSync(draft)).toBe(false);
		await writeFile(file, originalBytes);
		await cli(hub, dir, 0, 'restore', ref, commit);
		expect((await a('rev-parse', name)).trim()).toBe(commit);
		const url = hub.url + '/api/w/' + name + '/library';
		expect(await (await fetch(url)).json()).toMatchObject({ writable: true, items: [{ id: item.id }] });
		await cli(hub, dir, 0, 'try', name);
		expect(await (await fetch(url)).json()).toMatchObject({ writable: false });
	});

	it('공유와 라이브 동기화는 누락된 메타를 거절하고, 원본과 모든 판과 미사용 메타까지 다른 기기에 보낸다', async () => {
		const repos = await syncRepos();
		const { first, second, dir, store, bare, b } = repos;
		const sender = await machine(repos, first);
		await cli(sender, dir, 0, 'try', 'catalog');
		const draft = join(first + '.workspaces', 'catalog');
		await put(draft, itemPath, JSON.stringify(item));
		expect(await cli(sender, draft, 1, 'share')).toContain('metadata');
		expect(await bare('branch', '--list', 'catalog')).toBe('');
		const { older, newer, spare } = await media(first, draft);
		await put(draft, statementPath, JSON.stringify({ ...statement, from: 'deck-missing', scope: undefined }));
		expect(await cli(sender, draft, 1, 'check')).toContain(statementPath + '#/from');
		expect(await cli(sender, draft, 1, 'share')).toContain('metadata');
		expect(await bare('branch', '--list', 'catalog')).toBe('');
		await unlink(join(draft, statementPath));
		await putDeck(draft, 'book', deckJson({ id: 'book', title: '책', segments: [{
			id: 'first', scene: 'full-image', sceneVersion: 3, seed: 1, props: { image: 'media:' + 'b'.repeat(64), caption: '쪽', fit: 'fill', zoom: 1, centerX: 0.5, centerY: 0.5 }, beats: []
		}] }));
		expect(await cli(sender, draft, 1, 'share')).toContain('metadata');
		await unlink(join(draft, 'decks/book/deck.json'));
		await cli(sender, draft, 0, 'share');
		for (const hash of [original, older, newer, spare]) {
			expect(await readFile(join(store, object(hash)))).toEqual(await readFile(device(first, hash)));
			expect(existsSync(device(second, hash))).toBe(false);
		}
		await cli(sender, draft, 0, 'land');
		await cli(sender, dir, 0, 'sync');
		const receiver = await machine(repos, second);
		const previous = (await b('rev-parse', 'HEAD')).trim();
		const file = join(store, object(older));
		const bytes = await readFile(file);
		await writeFile(file, Buffer.alloc(bytes.length));
		expect(await cli(receiver, dir, 1, 'sync')).toContain('transfer');
		expect((await b('rev-parse', 'HEAD')).trim()).toBe(previous);
		expect(existsSync(join(second, itemPath))).toBe(false);
		await writeFile(file, bytes);
		await cli(receiver, dir, 0, 'sync');
		expect(await readFile(join(second, itemPath), 'utf8')).toBe(JSON.stringify(item));
		for (const hash of [original, older, newer, spare]) {
			expect(await readFile(device(second, hash))).toEqual(await readFile(device(first, hash)));
		}
	});
});
