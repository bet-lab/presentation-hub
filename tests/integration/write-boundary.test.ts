/** 같은 큐 안에서 실제 Git을 쓰는 라이브 한 곳을 확인한다. 허브와 내용 모두 시험이 만든 별도 리포다. */
import { createHash } from 'node:crypto';
import { chmod, mkdir, readFile, readlink, rename, stat, symlink, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createWriteService, writeSettings, type ValidateWrite } from '../../src/slices/content-landing/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { cleanAll } from '../helpers/clean-all.ts';
import { tempDir } from '../helpers/build.ts';
import { contentRepo, type ContentRepo } from '../helpers/content-repo.ts';

const origin = 'https://hub.example';
const endpoint = origin + '/api/hub/write-review';
const first = 'write-tests/a.json';
const second = 'write-tests/b.json';
const source = '{ "title": "첫 판" }\n';
const updated = '{"title":"둘째 판"}';
const cleanups: (() => Promise<void>)[] = [];
beforeEach(async () => {
	const home = await tempDir('ph-write-home-');
	cleanups.push(home.cleanup);
	vi.stubEnv('HOME', home.dir);
	vi.stubEnv('XDG_CONFIG_HOME', home.dir);
});
afterEach(async () => {
	vi.unstubAllEnvs();
	await cleanAll(cleanups.splice(0).toReversed());
});

/** 작성자 정보는 합성 리포 로컬에만 둔다. */
async function repository() {
	const repo = await contentRepo();
	cleanups.push(repo.cleanup);
	await repo.git('config', 'user.name', 'hub-test');
	await repo.git('config', 'user.email', 'hub-test@example.invalid');
	return repo;
}

/** Git 객체에서 확인한 값을 후보 검사의 입력으로 쓴다. 실제 검사 전체는 브라우저 시험의 조립된 서버가 실행한다. */
async function fixture(inspect?: (repo: ContentRepo, commit: string) => Promise<boolean>) {
	const hub = await repository();
	const repo = await repository();
	const file = (path: string) => join(repo.root, path);
	await mkdir(file('write-tests'));
	await writeFile(file(first), source);
	await writeFile(file(second), source);
	await repo.git('add', 'write-tests');
	await repo.git('commit', '-qm', '자료');
	const roots = { hubRoot: hub.root, contentRoot: repo.root };
	const validate: ValidateWrite = inspect ? (commit) => inspect(repo, commit) : async (commit) =>
		(await repo.git('cat-file', '-t', commit)).trim() === 'commit';
	const start = () => createWriteService(roots, { readCheckout, validate }, { testResources: true });
	const head = async () => (await repo.git('rev-parse', 'HEAD')).trim();
	return { repo, file, head, start };
}

/** 폼이나 권한 없는 출처의 요청을 만들 때도 요청 본문은 원문으로 둔다. */
function mutation(method: 'POST' | 'PUT', tag: string | null, body: string, from: string | null = origin, mime = 'application/json') {
	const headers = new Headers({ 'content-type': mime });
	if (tag !== null) headers.set('if-match', tag);
	if (from !== null) headers.set('origin', from);
	return new Request(endpoint, { method, headers, body });
}

/** GET이 강한 태그 한 개를 실제로 돌려주지 않으면 뒤의 변경을 실행하지 않는다. */
function tag(response: Response) {
	const value = response.headers.get('etag');
	if (!value || !/^"[0-9a-f]{64}"$/.test(value)) throw new Error('강한 태그 없음: ' + response.status);
	return value;
}

it('시험 모드와 명시적 허가가 함께 있는 서버에서만 시험 자원을 연다', () => {
	for (const NODE_ENV of ['production', 'test', 'development', undefined]) {
		for (const HUB_TEST_WRITE_RESOURCES of ['1', 'true', '0', undefined]) {
			expect(writeSettings({ NODE_ENV, HUB_TEST_WRITE_RESOURCES }).testResources)
				.toBe(NODE_ENV === 'test' && HUB_TEST_WRITE_RESOURCES === '1');
		}
	}
});

it('예제·허브·그 연결 워크트리와 다른 브랜치는 준비와 읽기와 변경 요청 모두에서 부작용이 없다', async () => {
	const hub = await repository();
	const other = await repository();
	const linked = await hub.addWorktree('linked', 'linked');
	const workspace = await other.addWorktree('draft', 'draft');
	const example = join(hub.root, 'examples/content');
	await mkdir(example, { recursive: true });
	const paths = [example, hub.root, linked, workspace];
	const state = () => Promise.all([hub, other].map(async (repo) => ({
		head: await repo.git('rev-parse', 'HEAD'),
		index: await readFile(join(repo.root, '.git/index')),
		hook: await stat(join(repo.root, '.git/hooks/pre-commit')).catch(() => null)
	})));
	const before = await state();
	for (const contentRoot of paths) {
		const service = createWriteService({ hubRoot: hub.root, contentRoot }, { readCheckout, validate: async () => true }, { testResources: true });
		const response = await service.review(new Request(endpoint));
		expect(await response.json()).toEqual({
			state: 'disabled', message: expect.any(String), changes: [],
			...(contentRoot === example && { example: true })
		});
		expect((await service.testResource(mutation('PUT', '"' + '0'.repeat(64) + '"', updated), 'a')).status).toBe(403);
	}
	expect(await state()).toEqual(before);
});

it('쓰기 거절 사유는 고정된 안내와 로컬 분류로만 알리고 예외 원문과 사용자 설정값을 숨긴다', async () => {
	const { start, repo, file } = await fixture();
	const hub = await repository();
	const example = join(hub.root, 'examples/content');
	await mkdir(example, { recursive: true });
	const log = vi.spyOn(console, 'warn').mockImplementation(() => {});
	try {
		const settings = { testResources: false };
		const validate = async () => true;
		const sample = createWriteService({ hubRoot: hub.root, contentRoot: example }, { readCheckout, validate }, settings);
		expect(await (await sample.review(new Request(endpoint))).json()).toEqual({
			state: 'disabled', message: '허브의 기본 예제는 읽기 전용입니다.', changes: [], example: true
		});
		expect(log).not.toHaveBeenCalled();
		const active = start();
		const etag = tag(await active.testResource(new Request(endpoint), 'a'));
		await repo.git('config', 'core.hooksPath', file('private-hooks'));
		const message = '훅 경로가 하나의 전역 설정으로 확인되지 않습니다. core.hooksPath와 저장소별 전달 설정을 확인해 주세요.';
		const rejected = await active.testResource(mutation('PUT', etag, updated), 'a');
		expect(rejected.status).toBe(403);
		expect(await rejected.json()).toEqual({ message });
		expect(log).toHaveBeenCalledExactlyOnceWith('[content-landing] read-only: core.hooksPath');
		log.mockClear();
		const disabled = start();
		for (let i = 0; i < 2; i++) {
			const status = await disabled.review(new Request(endpoint));
			expect(await status.json()).toEqual({ state: 'disabled', message, changes: [] });
		}
		const post = await disabled.review(mutation('POST', etag, '{"action":"discard"}'));
		expect(post.status).toBe(403);
		expect(await post.json()).toEqual({ message });
		expect(log).toHaveBeenCalledExactlyOnceWith('[content-landing] read-only: core.hooksPath');
		log.mockClear();
		const broken = async () => { throw Object.assign(new Error('원문'), { code: file('private-code') }); };
		const failure = createWriteService({ hubRoot: hub.root, contentRoot: repo.root }, { readCheckout: broken, validate }, settings);
		expect(await (await failure.review(new Request(endpoint))).text()).not.toMatch(/원문|private-code/);
		expect(await (await failure.review(mutation('POST', etag, '{"action":"discard"}'))).text()).not.toMatch(/원문|private-code/);
		expect(log).toHaveBeenCalledExactlyOnceWith('[content-landing] read-only: hub-checkout');
	} finally {
		log.mockRestore();
	}
});

it('시작 때만 인덱스를 복구한다. 조회는 인덱스가 없어도 읽되 훅을 거두면 복구 없이 막는다', async () => {
	const { repo, file, start } = await fixture();
	const index = file('.git/index');
	await unlink(index);
	const service = start();
	await service.ready;
	expect(await repo.git('diff', '--cached', '--name-only')).toBe('');
	await unlink(index);
	const check = async (state: 'clean' | 'blocked') => {
		const results = await Promise.all([
			...Array.from({ length: 6 }, () => service.review(new Request(endpoint))),
			service.review(new Request(endpoint, { method: 'HEAD' }))
		]);
		for (const response of results) {
			expect(response.headers.get('cache-control')).toBe('no-store');
			expect(response.headers.has('etag')).toBe(false);
			expect(await response.json()).toMatchObject({ state, changes: [] });
		}
		await expect(stat(index)).rejects.toMatchObject({ code: 'ENOENT' });
	};
	await check('clean');
	const hook = file('.git/hooks/pre-commit');
	const original = await readFile(hook);
	await rename(hook, hook + '.before');
	await check('blocked');
	expect(await readFile(hook + '.before')).toEqual(original);
	await expect(stat(hook)).rejects.toMatchObject({ code: 'ENOENT' });
});

it('커밋 원문의 강한 태그를 쓴다. 부적합한 요청은 파일·커밋을 바꾸지 않는다', async () => {
	const { start, head, file } = await fixture();
	const service = start();
	const before = await head();
	const response = await service.testResource(new Request(endpoint), 'a');
	expect(await response.text()).toBe(source);
	const current = tag(response);
	expect(current).toBe('"' + createHash('sha256').update(source).digest('hex') + '"');
	for (const id of ['..', 'a.json', 'A', 'a/b', 'a\\b', '%2e%2e', '', 'a'.repeat(65)]) {
		expect((await service.testResource(new Request(endpoint), id)).status).toBe(404);
	}
	const put = (request: Request) => service.testResource(request, 'a');
	for (const bad of ['*', 'W/' + current, current + ', ' + current, '']) {
		expect((await put(mutation('PUT', bad, updated))).status).toBe(412);
	}
	expect((await put(mutation('PUT', null, updated))).status).toBe(428);
	expect((await put(mutation('PUT', current, updated, null))).status).toBe(403);
	expect((await put(mutation('PUT', current, updated, 'https://other.example'))).status).toBe(403);
	expect((await put(mutation('PUT', current, updated, origin, 'text/plain'))).status).toBe(415);
	expect((await put(mutation('PUT', current, '{"path":"x","title":"a"}'))).status).toBe(400);
	expect((await put(mutation('PUT', current, '{"title":"   "}'))).status).toBe(422);
	expect((await put(mutation('PUT', current, '가'.repeat(24000)))).status).toBe(413);
	expect(await head()).toBe(before);
	expect(await readFile(file(first), 'utf8')).toBe(source);
});

it('같은 태그로 경합하면 하나만 커밋하고 동시에 요청한 다른 파일은 새 부모 위에 저장한다', async () => {
	const { start, head, repo, file } = await fixture();
	const service = start();
	const before = await head();
	const current = tag(await service.testResource(new Request(endpoint), 'a'));
	const save = (id: string, title: string) => service.testResource(mutation('PUT', current, JSON.stringify({ title })), id);
	const [a, b, next] = await Promise.all([save('a', '첫 요청'), save('a', '둘째 요청'), save('b', '다른 파일')]);
	expect([a.status, b.status].sort()).toEqual([204, 412]);
	expect(next.status).toBe(204);
	expect((await repo.git('rev-parse', 'HEAD~2')).trim()).toBe(before);
	expect(await repo.git('status', '--porcelain')).toBe('');
	expect(await readFile(file(second), 'utf8')).toBe('{"title":"다른 파일"}');
	expect(await (await service.testResource(new Request(endpoint), 'a')).text()).toBe(await repo.git('show', 'HEAD:' + first));
});

it('후보 검사 예외는 424로 알려 원본을 남기고 큐의 다음 저장은 통과한다', async () => {
	const { start, head, file } = await fixture(async (repo, commit) => {
		if (await repo.git('show', commit + ':' + first) === updated) throw new Error('검사 비밀값');
		return true;
	});
	const service = start();
	const before = await head();
	const current = tag(await service.testResource(new Request(endpoint), 'a'));
	const rejected = await service.testResource(mutation('PUT', current, updated), 'a');
	expect(rejected.status).toBe(424);
	expect(await rejected.text()).not.toContain('비밀값');
	expect(await head()).toBe(before);
	expect(await readFile(file(first), 'utf8')).toBe(source);
	expect((await service.testResource(mutation('PUT', current, updated), 'b')).status).toBe(204);
});

it('숨긴 바이트와 모드·추가·삭제를 모두 대조한 뒤 확인받은 판만 버린다', async () => {
	const { start, file, head } = await fixture();
	const service = start();
	await service.ready;
	const before = await head();
	const added = file('write-tests/new.json');
	await writeFile(added, Buffer.alloc(10000, 65));
	await unlink(file(second));
	await chmod(file(first), 0o755);
	const get = () => service.review(new Request(endpoint));
	const discard = (etag: string) => service.review(mutation('POST', etag, '{"action":"discard"}'));
	const initial = await get();
	const previous = tag(initial);
	const report = await initial.json();
	expect(report.changes).toHaveLength(3);
	expect(report.changes).toEqual(expect.arrayContaining([
		expect.objectContaining({ path: first, kind: 'mode', modes: { before: '100644', after: '100755' } }),
		expect.objectContaining({ path: second, kind: 'deleted', modes: { before: '100644', after: null } }),
		{ path: 'write-tests/new.json', kind: 'added', before: null, after: null, modes: { before: null, after: '100644' } }
	]));
	await writeFile(added, Buffer.alloc(10000, 66));
	expect((await discard(previous)).status).toBe(412);
	expect(await readFile(added)).toEqual(Buffer.alloc(10000, 66));
	const current = tag(await get());
	expect(current).not.toBe(previous);
	expect((await discard(current)).status).toBe(204);
	expect((await discard(current)).status).toBe(412);
	expect(await head()).toBe(before);
	expect((await stat(file(first))).mode & 0o111).toBe(0);
	expect(await readFile(file(second), 'utf8')).toBe(source);
	await expect(stat(added)).rejects.toMatchObject({ code: 'ENOENT' });
});

it('외부 변경의 전체 후보를 검사한다. 거절 뒤에는 바이트를 남기고 새 확인으로 한 번만 받아들인다', async () => {
	const { start, file, head, repo } = await fixture(async (repo, commit) =>
		(await repo.git('show', commit + ':' + first)) === updated && (await repo.git('show', commit + ':' + second)) === updated);
	const service = start();
	await service.ready;
	const before = await head();
	const testTag = tag(await service.testResource(new Request(endpoint), 'a'));
	await writeFile(file(first), updated);
	const get = () => service.review(new Request(endpoint));
	const previous = tag(await get());
	const accept = (etag: string) => service.review(mutation('POST', etag, '{"action":"accept"}'));
	expect((await service.testResource(mutation('PUT', testTag, updated), 'a')).status).toBe(409);
	expect((await accept(previous)).status).toBe(422);
	expect(await head()).toBe(before);
	expect(await readFile(file(first), 'utf8')).toBe(updated);
	await writeFile(file(second), updated);
	expect((await accept(previous)).status).toBe(412);
	const current = tag(await get());
	expect((await accept(current)).status).toBe(204);
	expect((await accept(current)).status).toBe(412);
	expect((await repo.git('rev-parse', 'HEAD^')).trim()).toBe(before);
	expect(await repo.git('status', '--porcelain')).toBe('');
});

it('비공개 파일이 섞이면 경로·값과 태그를 숨긴 채 조치를 막는다', async () => {
	const { start, file, head } = await fixture();
	const service = start();
	await service.ready;
	const before = await head();
	await writeFile(file(first), updated);
	const current = tag(await service.review(new Request(endpoint)));
	await writeFile(file('.env.private'), 'SECRET=1234');
	const result = await service.review(new Request(endpoint));
	expect(result.headers.has('etag')).toBe(false);
	const body = await result.text();
	expect(JSON.parse(body)).toMatchObject({ state: 'blocked', changes: [] });
	expect(body).not.toMatch(/private|SECRET|1234/);
	expect((await service.review(mutation('POST', current, '{"action":"discard"}'))).status).toBe(412);
	expect(await readFile(file('.env.private'), 'utf8')).toBe('SECRET=1234');
	expect(await readFile(file(first), 'utf8')).toBe(updated);
	expect(await head()).toBe(before);
});

it('장면 진입점·공용 코드·테마 글꼴은 이름과 모드만 보여 주고 검토한 변경 전체를 처리한다', async () => {
	const { start, file, head } = await fixture();
	const service = start();
	await service.ready;
	const before = await head();
	const files = ['scenes/chart/mount.ts', 'scenes/_shared/axis.ts', 'themes/ink/fonts/mono.woff2', 'themes/ink/fonts/OFL.txt'];
	for (const path of files) {
		await mkdir(join(file(path), '..'), { recursive: true });
		await writeFile(file(path), '비공개 원문');
	}
	const read = () => service.review(new Request(endpoint));
	const preview = await read();
	const info = await preview.json();
	expect(info.state).toBe('changed');
	expect(info.changes).toHaveLength(files.length);
	for (const path of files) {
		expect(info.changes).toContainEqual({ path, kind: 'added', before: null, after: null, modes: { before: null, after: '100644' } });
	}
	await writeFile(file(files[2]), Buffer.from([0, 255]));
	const discard = (etag: string) => service.review(mutation('POST', etag, '{"action":"discard"}'));
	expect((await discard(tag(preview))).status).toBe(412);
	expect((await discard(tag(await read()))).status).toBe(204);
	for (const path of files) await expect(stat(file(path))).rejects.toMatchObject({ code: 'ENOENT' });
	expect(await head()).toBe(before);
});

it('검토 요청은 한 가지 동작과 같은 출처, 강한 태그만 받는다. 본문·출처·태그가 잘못되면 버리지 않는다', async () => {
	const { start, file, head } = await fixture();
	const service = start();
	await service.ready;
	const before = await head();
	await writeFile(file(first), updated);
	const current = tag(await service.review(new Request(endpoint)));
	const discard = '{"action":"discard"}';
	const post = (request: Request) => service.review(request);
	expect((await post(mutation('POST', current, discard, null))).status).toBe(403);
	expect((await post(mutation('POST', current, discard, 'https://elsewhere.example'))).status).toBe(403);
	expect((await post(mutation('POST', current, discard, origin, 'application/jsonp'))).status).toBe(415);
	expect((await post(mutation('POST', null, discard))).status).toBe(428);
	for (const bad of [current + ', ' + current, 'W/' + current, '*']) {
		expect((await post(mutation('POST', bad, discard))).status).toBe(412);
	}
	for (const bad of ['{}', '{"action":"discard","path":"decks/demo/deck.json"}', '{"action":"accept","action":"discard"}']) {
		expect((await post(mutation('POST', current, bad))).status).toBe(400);
	}
	expect((await post(mutation('POST', current, discard + ' '.repeat(1024)))).status).toBe(413);
	expect(await readFile(file(first), 'utf8')).toBe(updated);
	expect(await head()).toBe(before);
});

it('덱의 제목 이외 필드가 바뀌면 본문을 내보내지 않고 같은 화면이어도 다른 확인을 요구한다', async () => {
	const { start, file } = await fixture();
	const service = start();
	await service.ready;
	const deck = file('decks/demo/deck.json');
	const edit = (notes: string) => writeFile(deck, JSON.stringify({ title: '새 제목', notes }));
	await edit('비밀값');
	const one = await service.review(new Request(endpoint));
	const json = await one.text();
	expect(json).toContain('새 제목');
	expect(json).not.toContain('비밀값');
	await edit('다른 비밀값');
	const two = await service.review(new Request(endpoint));
	expect(await two.text()).toBe(json);
	expect(tag(two)).not.toBe(tag(one));
	expect((await service.review(mutation('POST', tag(one), '{"action":"discard"}'))).status).toBe(412);
	expect(await readFile(deck, 'utf8')).toContain('다른 비밀값');
});

it('같은 이름의 새 리포로 교체해도 앞 리포에서 시작한 서비스가 새 훅이나 커밋을 만들지 않는다', async () => {
	const { start, repo, file } = await fixture();
	const service = start();
	const etag = tag(await service.testResource(new Request(endpoint), 'a'));
	const replacement = await repository();
	const head = await replacement.git('rev-parse', 'HEAD');
	await rename(repo.root, repo.root + '-previous');
	await rename(replacement.root, repo.root);
	expect((await service.testResource(mutation('PUT', etag, updated), 'a')).ok).toBe(false);
	await expect(stat(file('.git/hooks/pre-commit'))).rejects.toMatchObject({ code: 'ENOENT' });
	expect(await repo.git('rev-parse', 'HEAD')).toBe(head);
});

it('손상된 중단 기록은 최초 게시를 막고 파일·인덱스·기록을 그대로 보존한다', async () => {
	const { start, file, head } = await fixture();
	const before = await head();
	await writeFile(file(first), updated);
	const index = await readFile(file('.git/index'));
	const record = file('.git/hub-write.json');
	await writeFile(record, '{"from":"인식할 수 없는 값"}');
	const service = start();
	expect(await service.ready).toEqual({ startBlocked: true });
	const review = await service.review(new Request(endpoint));
	expect(await review.json()).toMatchObject({ state: 'blocked', changes: [] });
	expect(review.headers.has('etag')).toBe(false);
	expect((await service.review(mutation('POST', '"' + '0'.repeat(64) + '"', '{"action":"discard"}'))).ok).toBe(false);
	expect(await head()).toBe(before);
	expect(await readFile(file(first), 'utf8')).toBe(updated);
	expect(await readFile(file('.git/index'))).toEqual(index);
	expect(await readFile(record, 'utf8')).toBe('{"from":"인식할 수 없는 값"}');
});

it('인덱스가 잠겨 시작 복구가 실패하면 게시를 보류하고 재시작에서만 다시 시도한다', async () => {
	const { start, repo, file } = await fixture();
	await unlink(file('.git/index'));
	await writeFile(file('.git/index.lock'), '다른 작업');
	const service = start();
	expect(await service.ready).toEqual({ startBlocked: true });
	expect(await (await service.review(new Request(endpoint))).json()).toMatchObject({
		state: 'blocked', message: expect.stringContaining('index.lock'), changes: []
	});
	expect((await service.testResource(new Request(endpoint), 'a')).status).toBe(503);
	expect(await readFile(file('.git/index.lock'), 'utf8')).toBe('다른 작업');
	await unlink(file('.git/index.lock'));
	expect(await (await service.review(new Request(endpoint))).json()).toMatchObject({ state: 'blocked' });
	await expect(stat(file('.git/index'))).rejects.toMatchObject({ code: 'ENOENT' });
	expect(await start().ready).toEqual({});
	expect(await repo.git('diff', '--cached', '--name-only')).toBe('');
});

it('지원하지 않는 커밋의 링크가 있어도 중단 흔적이 없으면 발표를 열고 쓰기만 거절한다', async () => {
	const { start, repo, file, head } = await fixture();
	await symlink(first, file('private-link'));
	await repo.git('add', 'private-link');
	await repo.git('commit', '-qm', 'link');
	const before = await head();
	const service = start();
	expect(await service.ready).toEqual({});
	const live = service.startPublication(() => ({ close: async () => {}, opened: true }));
	expect(await live.read(async (publication) => publication.opened)).toBe(true);
	await live.close();
	const info = await service.review(new Request(endpoint));
	expect(await info.json()).toEqual({ state: 'disabled', message: expect.stringContaining('링크'), changes: [] });
	const post = () => mutation('POST', '"' + '0'.repeat(64) + '"', '{"action":"discard"}');
	expect((await service.review(post())).status).toBe(403);
	await writeFile(file('.git/hub-write.json'), '{');
	const stopped = start();
	expect(await stopped.ready).toEqual({ startBlocked: true });
	expect((await stopped.review(post())).status).toBe(503);
	expect(await readFile(file('.git/hub-write.json'), 'utf8')).toBe('{');
	expect(await head()).toBe(before);
});

it('검사 중 main.lock이 생겨도 다른 Git의 잠금과 원문을 보존하고 해제 뒤 재시작 없이 검토한다', async () => {
	const { start, head, file } = await fixture(async (repo) => {
		await writeFile(join(repo.root, '.git/refs/heads/main.lock'), 'busy', { flag: 'wx' });
		return true;
	});
	const service = start();
	await service.ready;
	const before = await head();
	await writeFile(file(first), updated);
	const read = () => service.review(new Request(endpoint));
	const etag = tag(await read());
	expect((await service.review(mutation('POST', etag, '{"action":"accept"}'))).status).toBe(412);
	const lock = file('.git/refs/heads/main.lock');
	expect(await readFile(lock, 'utf8')).toBe('busy');
	expect(await readFile(file(first), 'utf8')).toBe(updated);
	expect(await head()).toBe(before);
	await expect(stat(file('.git/hub-write.json'))).rejects.toMatchObject({ code: 'ENOENT' });
	const blocked = await read();
	expect(blocked.headers.has('etag')).toBe(false);
	expect(await blocked.json()).toMatchObject({ state: 'blocked', message: expect.stringContaining('main.lock'), changes: [] });
	await unlink(lock);
	expect(tag(await read())).toBe(etag);
});

it('스테이징과 미해결 병합을 구분하고 작업 파일이 HEAD와 같아도 충돌 인덱스를 유지한다', async () => {
	const { start, repo, file } = await fixture();
	await writeFile(file(first), updated);
	await repo.git('add', first);
	const staged = start();
	expect(await (await staged.review(new Request(endpoint))).json()).toMatchObject({
		state: 'blocked', message: expect.stringContaining('스테이징'), changes: []
	});
	await repo.git('switch', '-c', 'another');
	await repo.git('commit', '-qm', 'another');
	await repo.git('switch', 'main');
	await writeFile(file(first), 'main');
	await repo.git('commit', '-qam', 'main');
	await expect(repo.git('merge', 'another')).rejects.toThrow();
	await writeFile(file(first), 'main');
	const index = await readFile(file('.git/index'));
	const service = start();
	expect(await service.ready).toEqual({});
	expect(await (await service.review(new Request(endpoint))).json()).toMatchObject({
		state: 'blocked', message: expect.stringContaining('병합 충돌'), changes: []
	});
	expect(await readFile(file('.git/index'))).toEqual(index);
});

it('인덱스에만 있는 원문이 남은 채 시작해도 지우지 않고 알리며, 스테이징을 풀면 재시작 없이 다시 쓴다', async () => {
	const { start, repo, file } = await fixture();
	await writeFile(file(first), 'staged only');
	await writeFile(file('draft.txt'), 'new and staged only');
	await repo.git('add', first, 'draft.txt');
	await writeFile(file(first), source);
	await unlink(file('draft.txt'));
	const index = await readFile(file('.git/index'));
	const service = start();
	expect(await service.ready).toEqual({});
	const read = async () => (await service.review(new Request(endpoint))).json();
	expect(await read()).toMatchObject({ state: 'blocked', message: expect.stringContaining('git diff --cached'), changes: [] });
	expect(await readFile(file('.git/index'))).toEqual(index);
	expect(await repo.git('show', ':draft.txt')).toBe('new and staged only');
	expect(await repo.git('show', ':' + first)).toBe('staged only');
	await repo.git('restore', '--staged', '.');
	expect(await read()).toMatchObject({ state: 'clean' });
	const etag = tag(await service.testResource(new Request(endpoint), 'a'));
	expect((await service.testResource(mutation('PUT', etag, updated), 'a')).status).toBe(204);
});

it('쓰기 허가가 사라진 라이브도 중단 기록이 남아 있으면 최초 게시를 막고 기록을 보존한다', async () => {
	const { start, repo, file } = await fixture();
	await start().ready;
	const hook = await readFile(file('.git/hooks/pre-commit'));
	await repo.git('config', 'core.hooksPath', 'own-hooks');
	const readOnly = start();
	expect(await readOnly.ready).toEqual({});
	expect(await (await readOnly.review(new Request(endpoint))).json()).toMatchObject({ state: 'disabled' });
	const record = file('.git/hub-write.json');
	await writeFile(record, '{');
	await writeFile(file(first), updated);
	const blocked = start();
	expect(await blocked.ready).toEqual({ startBlocked: true });
	expect(await (await blocked.review(new Request(endpoint))).json()).toMatchObject({
		state: 'blocked', message: expect.stringContaining('저장하다 끊긴 기록'), changes: []
	});
	expect(await readFile(record, 'utf8')).toBe('{');
	expect(await readFile(file(first), 'utf8')).toBe(updated);
	expect(await readFile(file('.git/hooks/pre-commit'))).toEqual(hook);
	await expect(stat(file('own-hooks/pre-commit'))).rejects.toMatchObject({ code: 'ENOENT' });
});

it('깨진 복구 링크도 중단 흔적이다. 권한을 잃은 요청과 재시작 모두 원문과 링크를 보존한다', async () => {
	const { start, file } = await fixture();
	const active = start();
	await active.ready;
	await writeFile(file(first), updated);
	const etag = tag(await active.review(new Request(endpoint)));
	const hook = file('.git/hooks/pre-commit');
	const record = file('.git/hub-restore');
	await rename(hook, hook + '.saved');
	await symlink('not-present', record);
	const request = () => mutation('POST', etag, '{"action":"discard"}');
	expect((await active.review(request())).status).toBe(503);
	const restarted = start();
	expect(await restarted.ready).toEqual({ startBlocked: true });
	expect((await restarted.review(request())).status).toBe(503);
	await expect(stat(hook)).rejects.toMatchObject({ code: 'ENOENT' });
	expect(await readlink(record)).toBe('not-present');
	expect(await readFile(file(first), 'utf8')).toBe(updated);
});
