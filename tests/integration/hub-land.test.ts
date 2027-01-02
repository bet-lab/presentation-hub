/** 빌드한 CLI와 adapter-node를 예제 사본의 Git에만 연결한다. 운영 주소·사용자 설정·원격 없이 시험한다. */
import { execFile } from 'node:child_process';
import { mkdir, readFile, readlink, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, expect, it, vi } from 'vitest';
import { commandRepositoryId, createWriteService, HUB_COMMAND_VERSION } from '../../src/slices/content-landing/index.server.ts';
import type { LiveListJson } from '../../src/slices/stage-build/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { copyExampleContent, HUB } from '../helpers/build.ts';
import { builderBarrier, type BuilderBarrier } from '../helpers/builder-barrier.ts';
import { cleanAll } from '../helpers/clean-all.ts';
import { gitIn } from '../helpers/content-repo.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { run } from '../helpers/hub-commands.ts';
import { themeCss } from '../helpers/theme.ts';

const land = '/api/hub/land';
const review = '/api/hub/write-review';
const resource = '/api/hub/test-write-resources/one';
const file = 'write-tests/one.json';
const deck = 'decks/book/deck.json';
const component = 'scenes/sample-card/Scene.svelte';
const journal = '.git/hub-write.json';
const branch = 'study/book';
const cleanup: (() => Promise<void>)[] = [];
afterEach(() => cleanAll(cleanup.splice(0).reverse()));

const title = (value: string) => JSON.stringify({ title: value });
const book = (value: string) => deckJson({
	id: 'book', title: value, segments: [{ id: 'card', scene: 'sample-card', sceneVersion: 1, seed: 1, props: { title: value }, beats: [] }]
});

/** 반영이 저절로 남긴 버전을 뺀 덱의 글이다. */
const shown = (text: string) => JSON.parse(text, (key, value) => (key === 'takes' ? undefined : value));

async function commit(root: string) {
	const git = gitIn(root);
	await git('add', '-A');
	await git('commit', '-qm', '반영 시험');
	return (await git('rev-parse', 'HEAD')).trim();
}

async function setup(format: 'sha1' | 'sha256' = 'sha1', ignore = 'node_modules/\n', bake = false) {
	const content = await copyExampleContent();
	cleanup.push(content.cleanup);
	const { root } = content;
	const git = gitIn(root);
	await git('init', '--quiet', '--object-format=' + format, '-b', 'main');
	await writeFile(join(root, '.gitignore'), ignore);
	// 통합 시험에서는 그려 보는 검사를 요구하지 않는 장면을 쓴다. 브라우저 시험은 원래 예제의 미리보기까지 검사한다.
	await unlink(join(root, 'scenes/sample-card/preview.json'));
	if (bake) await rename(join(root, 'decks'), join(dirname(root), 'examples'));
	await putDeck(root, 'book', book('처음'));
	await mkdir(join(root, 'write-tests'));
	await writeFile(join(root, file), title('처음'));
	const initial = await commit(root);
	const home = dirname(root);
	const draft = join(home, 'book');
	await git('worktree', 'add', '--quiet', '-b', branch, draft, 'main');
	const head = async () => (await git('rev-parse', 'HEAD')).trim();
	const start = async (barrier?: BuilderBarrier, hook?: string) => {
		const hub = await startHub({
			content: root,
			nodeArgs: [
				...(barrier ? ['--import', fileURLToPath(new URL('../helpers/swap-builder.ts', import.meta.url))] : []),
				...(hook ? ['--import', hook] : [])
			],
			env: {
				...(bake ? { HUB_TEST_SKIP_BAKE: '0', HUB_DATA_DIR: join(home, 'data') } : {}),
				HOME: home, XDG_CONFIG_HOME: home, HUB_TEST_WRITE_RESOURCES: '1', HUB_TEST_PAGES: '1',
				pnpm_config_offline: 'true', PH_TEST_BUILDER: barrier?.builderJs ?? ''
			}
		});
		cleanup.push(hub.close);
		if (barrier) cleanup.push(barrier.open);
		return hub;
	};
	const cli = (hub: Hub, cwd = home, ...args: string[]) =>
		run(process.execPath, [join(HUB, 'build/hub.js'), '--server', hub.url, 'land', ...args], cwd);
	return { root, git, head, initial, draft, start, cli };
}

const headers = (hub: Pick<Hub, 'url'>) => ({ origin: hub.url, 'content-type': 'application/json', 'x-hub-command-version': HUB_COMMAND_VERSION });
const post = (hub: Hub, value: unknown, extra: Record<string, string> = {}) => fetch(hub.url + land, {
	method: 'POST', headers: { ...headers(hub), ...extra }, body: typeof value === 'string' ? value : JSON.stringify(value)
});

async function list(hub: Hub): Promise<LiveListJson> {
	const res = await fetch(hub.url + '/decks.json');
	expect(res.status, hub.output()).toBe(200);
	const result: LiveListJson = await res.json();
	expect(result.generation, hub.output()).toMatch(/^[0-9a-f]{16}$/);
	expect(result.unreadable).toEqual([]);
	return result;
}

async function etag(hub: Hub) {
	const result = await fetch(hub.url + resource);
	expect(result.status).toBe(200);
	const tag = result.headers.get('etag');
	if (!tag) throw new Error('시험 자원에 태그가 없다');
	return tag;
}

const save = (hub: Hub, tag: string) => fetch(hub.url + resource, {
	method: 'PUT', headers: { ...headers(hub), 'if-match': tag }, body: title('저장')
});

/** 실제 연결은 격리한 서버로만 열고 프록시가 전달하는 Host와 원래 클라이언트의 Origin을 분리한다. */
function throughProxy(hub: Hub, host: string, origin: string) {
	return new Promise<number | undefined>((resolve, reject) => {
		const req = request(hub.url + land, {
			method: 'POST', headers: {
				...headers(hub), host, origin, 'x-forwarded-host': 'other.ts.net', 'x-forwarded-proto': 'http', 'tailscale-user-login': 'someone@example.com'
			}
		}, (res) => {
			res.once('error', reject);
			res.once('end', () => resolve(res.statusCode));
			res.resume();
		});
		req.once('error', reject);
		req.end(JSON.stringify({ branch }));
	});
}

/** 인사와 구독 중의 모든 알림을 끝까지 모은다. 다음 HTTP 요청이 끝날 때까지 온 중복도 함께 센다. */
async function subscribe(hub: Hub, first: LiveListJson) {
	const response = await fetch(hub.url + '/events');
	const reader = response.body?.pipeThrough(new TextDecoderStream()).getReader();
	if (!reader) throw new Error('알림 연결이 없다');
	let stream = '';
	const collect = (async () => {
		for (;;) {
			const chunk = await reader.read();
			if (chunk.done) return;
			stream += chunk.value;
		}
	})();
	cleanup.push(async () => { await reader.cancel(); await collect; });
	const events = () => [...stream.matchAll(/^event: (build|decks)\ndata: (.+)\n\n/gm)].map(([, name, data]) => {
		const notice = JSON.parse(data);
		return name === 'build' ? [name, notice.ok, notice.generation] : [name, notice.revision];
	});
	await expect.poll(events).toEqual(notices(first));
	return events;
}
const notices = (list: LiveListJson) => [['build', true, list.generation], ['decks', list.revision]];

it('판·출처·닫힌 요청과 실제 작업 사본의 저장소 및 커밋을 대조한다. 서버가 꺼져 있으면 쓰지 않는다', async () => {
	const { start, draft, root, head, initial, cli } = await setup();
	const hub = await start();
	const version = await fetch(hub.url + '/api/hub/command-version');
	expect(version.headers.get('cache-control')).toContain('no-store');
	expect(await version.json()).toEqual({ version: HUB_COMMAND_VERSION });
	const mismatch = await post(hub, { branch }, { 'x-hub-command-version': '1' });
	expect(mismatch.status).toBe(409);
	expect(await mismatch.json()).toMatchObject({ state: 'rejected', code: 'version-mismatch' });
	const remote = 'hub.test.ts.net:8443';
	expect(await throughProxy(hub, remote, 'https://' + remote)).toBe(200);
	for (const other of ['http://' + remote, 'https://hub.test.ts.net', hub.url, 'https://other.ts.net']) {
		expect(await throughProxy(hub, remote, other)).toBe(403);
	}
	expect((await post(hub, { branch }, { origin: 'https://' + remote })).status).toBe(403);
	expect((await post(hub, { branch }, { 'content-type': 'application/octet-stream' })).status).toBe(415);
	for (const value of ['{', '{"branch":"a","branch":"b"}', { branch, root }, { branch: 'main' }, { branch: 'refs/heads/test' }]) {
		expect((await post(hub, value)).status).toBe(400);
	}
	expect((await post(hub, ' '.repeat(8200))).status).toBe(413);
	expect((await post(hub, { branch: 'absent' })).status).toBe(404);
	expect(await (await post(hub, { branch })).json()).toEqual({ state: 'unchanged', head: initial });
	const repository = commandRepositoryId(join(root, '.git'));
	await writeFile(join(draft, file), title('이동'));
	const commitId = await commit(draft);
	for (const [checkout, code] of [
		[{ repository: '0'.repeat(64), commit: commitId }, 'repository'], [{ repository, commit: initial }, 'conflict']
	] as const) {
		const res = await post(hub, { branch, checkout });
		expect(res.status).toBe(409);
		expect(await res.json()).toMatchObject({ state: 'rejected', code });
	}
	await hub.close();
	expect(await cli(hub, draft)).toMatchObject({ code: 1, output: expect.stringContaining('허브 서버를 켜고') });
	expect(await head()).toBe(initial);
});

it('설치와 장면·덱·테마·타입·빌드 검사 및 병합이 실패하면 라이브와 이전 세대를 유지한다', { timeout: 180_000 }, async () => {
	const { start, root, draft, git, head, cli } = await setup();
	await writeFile(join(root, file), title('라이브'));
	const before = await commit(root);
	const hub = await start();
	const first = await list(hub);
	const events = await subscribe(hub, first);
	const original = await readFile(join(draft, component), 'utf8');
	const index = await readFile(join(root, '.git/index'));
	const cases = [
		[deck, '{}', 'deck'],
		[component, original.replace('const title', 'Math.random(); const title'), 'build'],
		[component, original.replace('const title', 'const n: number = "sensitive-value"; const title'), 'type'],
		[component, original.replace('<h2>', '<h3>'), 'build'],
		['themes/ink/theme.css', themeCss('ink', 'body { color: red; }'), 'theme'],
		['package.json', '{"dependencies":{"missing":"file:./no-package"}}', 'install'],
		['scenes/sample-card/preview.json', 'null', 'scene'],
		[deck, deckJson({ id: 'book', title: '민감한 제목', segments: [{
			id: 'image', scene: 'full-image', sceneVersion: 3, seed: 1,
			props: { image: 'media:' + 'a'.repeat(64), caption: '그림', fit: 'fill', zoom: 1, centerX: 0.5, centerY: 0.5 }, beats: []
		}] }), 'media'],
		[file, title('실험'), '']
	];
	for (const [name, bytes, step] of cases) {
		const logStart = hub.output().length;
		const target = join(draft, name);
		await mkdir(dirname(target), { recursive: true });
		await writeFile(target, bytes);
		await commit(draft);
		const result = await cli(hub, root, branch);
		expect(result.code, name + result.output).toBe(1);
		expect(result.output, name + hub.output()).toContain(name === file ? 'main과의 충돌' : '검사를 통과하지 못했습니다');
		expect(await head()).toBe(before);
		expect(await git('diff', '--name-only', 'HEAD')).toBe('');
		expect(await readFile(join(root, '.git/index'))).toEqual(index);
		expect(await list(hub)).toEqual(first);
		expect(events()).toEqual(notices(first));
		if (step) {
			const added = hub.output().slice(logStart);
			// 기기가 바빠 오래 걸리면 걸린 시간도 한 줄 남긴다.
			expect(added.trim().split('\n').filter((line) => !line.startsWith('[content-landing] slow: '))).toEqual(['[content-landing] validation failed: ' + step]);
			for (const value of [name, root, 'sensitive-value', '민감한 제목', 'no-package']) {
				expect(added + result.output).not.toContain(value);
			}
		}
		if (name.startsWith('themes/') || name.endsWith('preview.json')) await unlink(target);
		else await writeFile(target, await readFile(join(root, name)));
	}
});

it('무시 규칙을 바꿔 로컬 파일을 노출하는 반영은 거절하고 재시작 뒤에도 앞 세대를 연다', async () => {
	const rules = 'node_modules/\nnotes.local\n';
	const { start, root, draft, initial, head } = await setup('sha1', rules);
	await writeFile(join(root, 'notes.local'), 'local');
	await writeFile(join(draft, '.gitignore'), 'node_modules/\n');
	await putDeck(draft, 'book', book('후보'));
	await commit(draft);
	const hub = await start();
	const first = await list(hub);
	const events = await subscribe(hub, first);
	const index = await readFile(join(root, '.git/index'));
	const result = await post(hub, { branch });
	expect(result.status, hub.output()).toBe(409);
	expect(await result.json()).toMatchObject({ state: 'rejected' });
	expect((await post(hub, { branch: 'missing' })).status).toBe(404);
	expect(await list(hub)).toEqual(first);
	expect(events()).toEqual(notices(first));
	await hub.close();
	const restarted = await list(await start());
	expect(restarted.generation).toBe(first.generation);
	expect(restarted.decks).toEqual(first.decks);
	expect(await head()).toBe(initial);
	expect(await readFile(join(root, '.git/index'))).toEqual(index);
	expect(await readFile(join(root, '.gitignore'), 'utf8')).toBe(rules);
	expect(await readFile(join(root, 'notes.local'), 'utf8')).toBe('local');
	await expect(stat(join(root, journal))).rejects.toMatchObject({ code: 'ENOENT' });
});

it('삭제한 덱은 반영과 재시작 뒤 모두 목록에서 사라지고 읽기 오류도 남지 않는다', async () => {
	const { start, root, draft, head, git } = await setup();
	await unlink(join(draft, deck));
	const target = await commit(draft);
	const hub = await start();
	expect((await list(hub)).decks.some(item => item.id === 'book')).toBe(true);
	const result = await post(hub, { branch });
	expect(await result.json()).toEqual({ state: 'landed', head: target });
	const after = await list(hub);
	expect(after.decks.some(item => item.id === 'book')).toBe(false);
	await hub.close();
	expect((await list(await start())).decks).toEqual(after.decks);
	expect(await head()).toBe(target);
	expect(await git('status', '--porcelain')).toBe('');
	await expect(stat(join(root, dirname(deck)))).rejects.toMatchObject({ code: 'ENOENT' });
});

it('덱 삭제 중단 뒤 생긴 로컬 파일을 보존하고 원래 반영 보고서로만 재개한다', { timeout: 120_000 }, async () => {
	const { start, root, draft, head, git } = await setup('sha256', 'node_modules/\nnotes.local\n');
	await unlink(join(draft, deck));
	const target = await commit(draft);
	const hub = await start();
	await list(hub);
	const lock = join(root, '.git/index.lock');
	await writeFile(lock, 'locked', { flag: 'wx' });
	expect((await post(hub, { branch })).status).toBe(503);
	expect(await head()).toBe(target);
	const record = await readFile(join(root, journal));
	const index = await readFile(join(root, '.git/index'));
	const note = join(root, dirname(deck), 'notes.local');
	await mkdir(dirname(note), { recursive: true });
	await writeFile(note, 'keep');
	await unlink(lock);
	await putDeck(draft, 'book', book('다음 판'));
	await commit(draft);
	expect((await post(hub, { branch: 'missing' })).status).toBe(503);
	expect((await fetch(hub.url + '/decks.json')).status).toBe(503);
	expect(await readFile(join(root, journal))).toEqual(record);
	expect(await readFile(join(root, '.git/index'))).toEqual(index);
	expect(await readFile(note, 'utf8')).toBe('keep');
	await rename(note, join(dirname(root), 'saved'));
	expect((await post(hub, { branch: 'missing' })).status).toBe(404);
	expect((await list(hub)).decks.some(item => item.id === 'book')).toBe(false);
	expect(await head()).toBe(target);
	expect(await git('status', '--porcelain')).toBe('');
	await expect(stat(join(root, journal))).rejects.toMatchObject({ code: 'ENOENT' });
});

/** 잠금 파일만 바꾼 척해도 통과하지 않도록, 새 패키지의 코드를 장면이 실제로 가져와야 빌드된다. */
async function localPackage(root: string) {
	await mkdir(join(root, 'vendor'));
	await writeFile(join(root, 'vendor/package.json'), '{"name":"card-title","version":"1.0.0","type":"module","main":"index.js"}');
	await writeFile(join(root, 'vendor/index.js'), 'export const heading = "설치해서 그린 장면";');
	await writeFile(join(root, 'vendor/index.d.ts'), 'export declare const heading: string;');
	await writeFile(join(root, 'package.json'), '{"private":true,"type":"module","dependencies":{"card-title":"file:./vendor"}}');
	await writeFile(join(root, component), '<script lang="ts">import { heading } from "card-title";</script>\n<h1>{heading}</h1>');
	await promisify(execFile)('pnpm', ['install', '--lockfile-only', '--offline', '--ignore-workspace', '--no-frozen-lockfile'], { cwd: root });
}

it.each(['sha1', 'sha256'] as const)('%s 고정 뒤 실험이 이동해도 검사한 판만 한 번 게시하고 오래된 저장을 거절한다', { timeout: 120_000 }, async (format) => {
	const { start, root, draft, initial, head, git, cli } = await setup(format);
	expect(initial).toHaveLength(format === 'sha1' ? 40 : 64);
	await localPackage(draft);
	await putDeck(draft, 'book', book('검사한 판'));
	await writeFile(join(draft, file), title('반영'));
	const expected = await commit(draft);
	await git('branch', 'direct', expected);
	const barrier = await builderBarrier();
	cleanup.push(barrier.cleanup);
	const hub = await start(barrier);
	const before = await list(hub);
	const events = await subscribe(hub, before);
	const tag = await etag(hub);
	const builds = await barrier.starts();
	await barrier.hold();
	const landing = cli(hub, join(draft, 'scenes'));
	await barrier.started(builds + 1);
	await putDeck(draft, 'book', book('늦은 변경'));
	const late = await commit(draft);
	expect(await head()).toBe(initial);
	expect(await list(hub)).toEqual(before);
	await barrier.open();
	const landed = await landing;
	expect(landed.code, landed.output + hub.output()).toBe(0);
	const now = await head();
	expect(landed.output).toContain(now);
	// 버전에는 40자 커밋만 적는다. sha256 저장소에서는 앞 모습을 남기지 않고 실험의 커밋으로 앞당긴다.
	expect(landed.output).toContain(format === 'sha1' ? '앞 모습을 버전으로 남긴 슬라이드 · book: card' : '앞 모습을 버전으로 남기지 못한 덱 · book: ');
	const parents = (await git('rev-list', '--parents', '-n', '1', 'HEAD')).trim().split(' ');
	expect(parents).toEqual(format === 'sha1' ? [now, initial, expected] : [expected, initial]);
	// 직접 만든 작업 사본은 허브가 맞추지 않고 할 일만 알린다.
	expect(landed.output.includes('직접 만든 사본은 main 합치기')).toBe(format === 'sha1');
	expect((await save(hub, tag)).status).toBe(412);
	expect((await git('rev-parse', branch)).trim()).toBe(late);
	expect(shown(await readFile(join(root, deck), 'utf8'))).toEqual(JSON.parse(book('검사한 판')));
	expect(await readFile(join(draft, deck), 'utf8')).toBe(book('늦은 변경'));
	expect(await git('status', '--porcelain')).toBe('');
	const after = await list(hub);
	expect(after.generation).not.toBe(before.generation);
	expect(after.revision).not.toBe(before.revision);
	expect(after.decks.find((item) => item.id === 'book')?.title).toBe('검사한 판');
	expect(await (await post(hub, { branch: 'direct' })).json()).toEqual({ state: 'unchanged', head: now });
	expect(await barrier.starts()).toBe(builds + 1);
	expect(events()).toEqual([...notices(before), ...notices(after)]);
	await subscribe(hub, after);
	for (const path of ['present', 'presenter', 'capture', 'card']) {
		const res = await fetch(hub.url + '/decks/book/' + path);
		expect(res.status).toBe(200);
		expect(await res.text()).toContain('/g/' + after.generation + '/');
	}
});

it('실험 빌드를 멈춘 사이 저장이 끝나고 새 부모 위에서만 게시한다', { timeout: 120_000 }, async () => {
	const { start, draft, git, head } = await setup();
	await putDeck(draft, 'book', book('실험'));
	const source = await commit(draft);
	const barrier = await builderBarrier();
	cleanup.push(barrier.cleanup);
	const hub = await start(barrier);
	await list(hub);
	const tag = await etag(hub);
	const builds = await barrier.starts();
	await barrier.hold();
	const landing = post(hub, { branch });
	await barrier.started(builds + 1);
	const saving = save(hub, tag);
	await barrier.started(builds + 2);
	await barrier.release(builds + 2);
	expect((await saving).status, hub.output()).toBe(204);
	const saved = await head();
	await barrier.open();
	expect((await landing).status, hub.output()).toBe(200);
	expect((await git('log', '-1', '--format=%P')).trim()).toBe(saved + ' ' + source);
	expect(await git('show', 'HEAD:' + file)).toBe(title('저장'));
	expect(shown(await git('show', 'HEAD:' + deck))).toEqual(JSON.parse(book('실험')));
	expect(await barrier.starts()).toBe(builds + 3);
});

it('저장을 검사하는 동안 들어온 직접 만든 브랜치는 저장 커밋 위에 두 부모를 유지해 합친다', { timeout: 120_000 }, async () => {
	const { start, root, draft, git, head, cli } = await setup();
	await putDeck(draft, 'book', book('다른 파일'));
	const source = await commit(draft);
	await git('branch', 'manual', source);
	const barrier = await builderBarrier();
	cleanup.push(barrier.cleanup);
	const hub = await start(barrier);
	await list(hub);
	const tag = await etag(hub);
	const builds = await barrier.starts();
	await barrier.hold();
	const saving = save(hub, tag);
	await barrier.started(builds + 1);
	const landing = cli(hub, dirname(root), 'manual');
	await barrier.open();
	expect((await saving).status, hub.output()).toBe(204);
	const result = await landing;
	expect(result.code, result.output + hub.output()).toBe(0);
	expect(result.output).toContain(await head());
	expect((await git('rev-parse', 'HEAD^2')).trim()).toBe(source);
	expect(await git('show', 'HEAD^1:' + file)).toBe(title('저장'));
	expect(await readFile(join(root, file), 'utf8')).toBe(title('저장'));
	expect(shown(await readFile(join(root, deck), 'utf8'))).toEqual(JSON.parse(book('다른 파일')));
	expect(result.output).toContain('이어 고치려면 먼저 그 작업 사본에 라이브를 받으세요');
	expect(await git('status', '--porcelain')).toBe('');
});

it.each(['다음 저장', '서버 재시작'])('인덱스를 맞추다가 끊긴 반영은 %s 때 고정한 커밋으로 복구한다', { timeout: 120_000 }, async (when) => {
	const { start, root, draft, git, head, initial, cli } = await setup(when === '다음 저장' ? 'sha256' : 'sha1');
	await putDeck(draft, 'book', book('재개한 판'));
	await writeFile(join(draft, file), title('재개'));
	const target = await commit(draft);
	let hub = await start();
	const first = await list(hub);
	const tag = await etag(hub);
	const lock = join(root, '.git/index.lock');
	await writeFile(lock, '다른 쓰기', { flag: 'wx' });
	const interrupted = await post(hub, { branch });
	expect(interrupted.status, hub.output()).toBe(503);
	expect(await interrupted.json()).toMatchObject({ state: 'unknown', code: 'recovery-needed' });
	// sha1 저장소의 반영은 앞 모습을 더한 새 커밋으로 옮긴다. 복구도 그 커밋으로 끝난다.
	const moved = await head();
	expect((await git('rev-list', '--parents', '-n', '1', 'HEAD')).trim().split(' ').slice(1))
		.toEqual(when === '서버 재시작' ? [initial, target] : [initial]);
	const record = await readFile(join(root, journal), 'utf8');
	expect(JSON.parse(record)).toMatchObject({ from: initial, to: moved });
	expect(await (await fetch(hub.url + review)).json()).toMatchObject({ state: 'blocked' });
	for (const path of [
		'/decks.json', '/decks/book/present', '/decks/book/card', '/decks/book/capture', '/decks/book/presenter',
		'/decks/book/thumbnails/0', '/scenes/title/thumbnail', '/test-pages/embed?deck=book'
	]) {
		expect((await fetch(hub.url + path)).status, path).toBe(503);
	}
	await putDeck(draft, 'book', book('다음 판'));
	await commit(draft);
	if (when === '서버 재시작') {
		process.kill(hub.pid, 'SIGKILL');
		await hub.close();
		hub = await start();
		expect((await fetch(hub.url + '/decks.json')).status).toBe(503);
		const unknown = await post(hub, { branch });
		expect(unknown.status).toBe(503);
		expect(await unknown.json()).toMatchObject({ state: 'unknown', code: 'recovery-needed' });
		const fromCli = await cli(hub, root, branch);
		expect(fromCli.code).toBe(1);
		expect(fromCli.output).toContain('서버를 다시 시작');
		expect(fromCli.output).not.toContain('거절됐습니다');
		expect(await readFile(join(root, journal), 'utf8')).toBe(record);
		await hub.close();
		await unlink(lock);
		hub = await start();
	} else {
		const events = await subscribe(hub, first);
		await unlink(lock);
		// 일반 저장의 recover만 실행하면 파일은 맞춰도 세대와 읽기 차단이 그대로 남는다.
		expect((await save(hub, tag)).status, hub.output()).toBe(412);
		const after = await list(hub);
		expect(after.revision).not.toBe(first.revision);
		expect(events()).toEqual([...notices(first), ...notices(after)]);
	}
	expect((await list(hub)).decks.find((item) => item.id === 'book')?.title).toBe('재개한 판');
	expect(await head()).toBe(moved);
	expect((await readFile(join(root, deck), 'utf8')).includes('"takes"')).toBe(when === '서버 재시작');
	expect(await git('status', '--porcelain')).toBe('');
	await expect(stat(join(root, journal))).rejects.toMatchObject({ code: 'ENOENT' });
	expect(await (await fetch(hub.url + review)).json()).toMatchObject({ state: 'clean' });
});

it('허가를 잃거나 검사 도중 바깥 파일이 달라지면 이미 확인한 후보도 라이브에 쓰지 않는다', { timeout: 120_000 }, async () => {
	const { start, draft, root, git, head, initial } = await setup();
	await putDeck(draft, 'book', book('후보'));
	await commit(draft);
	const barrier = await builderBarrier();
	cleanup.push(barrier.cleanup);
	const hub = await start(barrier);
	const before = await list(hub);
	const builds = await barrier.starts();
	await barrier.hold();
	const landing = post(hub, { branch });
	await barrier.started(builds + 1);
	await writeFile(join(root, file), title('검사 중 외부 변경'));
	await barrier.open();
	const late = await landing;
	expect(late.status, hub.output()).toBe(409);
	expect(await late.json()).toMatchObject({ state: 'rejected', code: 'external' });
	expect(await readFile(join(root, file), 'utf8')).toBe(title('검사 중 외부 변경'));
	expect(await head()).toBe(initial);
	expect(await list(hub)).toEqual(before);
	await writeFile(join(root, file), title('처음'));
	await git('config', 'core.hooksPath', 'local-hooks');
	const disabled = await post(hub, { branch });
	expect(disabled.status).toBe(403);
	expect(await disabled.json()).toMatchObject({ state: 'rejected', code: 'read-only' });
	expect(await barrier.starts()).toBe(builds + 1);
	expect(await head()).toBe(initial);
});

it('관리 실험은 저장소를 확인한 뒤 저장 전 커밋을 넘기고 저장 후 고정한 커밋을 다시 대조한다', async () => {
	const { root, draft, head, initial } = await setup();
	const home = dirname(root);
	vi.stubEnv('HOME', home);
	vi.stubEnv('XDG_CONFIG_HOME', home);
	cleanup.push(async () => { vi.unstubAllEnvs(); });
	const repository = commandRepositoryId(join(root, '.git'));
	const url = 'https://hub.test.ts.net';
	const expected = { branch, checkout: { repository, commit: initial } };
	const calls: unknown[] = [];
	const checked: string[] = [];
	let saved = '';
	const writes = createWriteService({ hubRoot: HUB, contentRoot: root }, {
		readCheckout, validate: async () => false,
		landing: {
			prepareLand: async (command) => {
				calls.push(command);
				if (calls.length === 1) return { message: '충돌을 먼저 해결하세요.' };
				if (calls.length === 2) return { commit: '0'.repeat(40) };
				saved = await commit(draft);
				return { commit: saved };
			},
			withCandidate: async (commit, use) => {
				checked.push(commit);
				await use({ commit });
				return true;
			},
			publish: async (_, apply) => await apply() === true
		}
	}, { testResources: true });
	const submit = (value: unknown) => writes.land(new Request(url + land, {
		method: 'POST', headers: headers({ url }), body: JSON.stringify(value)
	}));
	await writeFile(join(draft, file), title('미저장 변경'));
	expect((await submit({ branch, checkout: { ...expected.checkout, repository: '0'.repeat(64) } })).status).toBe(409);
	expect(calls).toEqual([]);
	expect(await (await submit(expected)).json()).toMatchObject({ state: 'rejected', code: 'experiment' });
	expect(await (await submit(expected)).json()).toMatchObject({ state: 'rejected', code: 'conflict' });
	expect(checked).toEqual([]);
	const result = await submit(expected);
	expect(await result.json()).toEqual({ state: 'landed', head: saved });
	expect(calls).toEqual([expected, expected, expected]);
	expect(checked).toEqual([saved]);
	expect(await head()).toBe(saved);
});

it('실험 반영 뒤 실제 라이브 원본을 대조해 한 번만 게시하고 자동 굽기까지 마친다', { timeout: 120_000 }, async () => {
	const { root, draft, cli, start } = await setup('sha1', undefined, true);
	const barrier = await builderBarrier();
	cleanup.push(barrier.cleanup);
	const hub = await start(barrier);
	const output = join(dirname(root), 'data/bakes/book');
	const ready = async () => {
		await expect.poll(async () => (await list(hub)).decks[0]?.bake.state, { timeout: 45_000 }).toBe('ready');
		return readlink(join(output, '.current'));
	};
	const first = await ready();
	const before = await list(hub);
	const events = await subscribe(hub, before);
	const builds = await barrier.starts();
	const source = await readFile(join(draft, component), 'utf8');
	await writeFile(join(draft, component), source.replace('<h2>', '<h2>실험 '));
	await putDeck(draft, 'book', book('두 번째'));
	await commit(draft);
	const landed = await cli(hub, draft);
	expect(landed.code, landed.output + hub.output()).toBe(0);
	const after = await list(hub);
	expect(after.generation).not.toBe(before.generation);
	expect(await ready()).not.toBe(first);
	expect(await readFile(join(output, 'latest/deck.html'), 'utf8')).toContain('두 번째');
	expect(await barrier.starts()).toBe(builds + 1);
	expect(events().filter(([name]) => name === 'build')).toEqual([notices(before)[0], notices(after)[0]]);
});

it('기록 삭제 직후 외부에서 저장한 덱과 장면은 후보로 게시하지 않고 같은 서버에서 다시 빌드한다', { timeout: 90_000 }, async () => {
	const { root, git, initial, draft, head, start } = await setup();
	await putDeck(draft, 'book', book('실험'));
	const commitId = await commit(draft);
	const hook = join(dirname(root), 'after-journal.mjs');
	// 서버가 파일·인덱스를 다 맞춘 직후, 감시 알림보다 먼저 두 파일을 바꾼다.
	await writeFile(hook, `
		import fs from 'node:fs';
		import { syncBuiltinESMExports } from 'node:module';
		const unlink = fs.unlinkSync;
		fs.unlinkSync = (file) => {
			unlink(file);
			if (file !== ${JSON.stringify(join(root, journal))}) return;
			fs.unlinkSync = unlink;
			fs.writeFileSync(${JSON.stringify(join(root, deck))}, ${JSON.stringify(book('밖에서 저장'))});
			const path = ${JSON.stringify(join(root, component))};
			fs.writeFileSync(path, fs.readFileSync(path, 'utf8').replace('<h2>', '<h2>외부 '));
		};
		syncBuiltinESMExports();
	`);
	const hub = await start(undefined, hook);
	const before = await list(hub);
	const events = await subscribe(hub, before);
	const response = await post(hub, { branch });
	// 반영한 것은 실험의 커밋에 앞 모습을 더한 새 커밋이다
	const landed = await head();
	expect((await git('rev-list', '--parents', '-n', '1', landed)).trim().split(' ')).toEqual([landed, initial, commitId]);
	const text = await git('show', landed + ':' + deck);
	expect(shown(text)).toEqual(JSON.parse(book('실험')));
	expect(JSON.parse(text).segments[0].takes).toMatchObject([{ props: { title: '처음' } }, { use: true }]);
	expect(await readFile(join(root, deck), 'utf8')).toBe(book('밖에서 저장'));
	expect(await readFile(join(root, component), 'utf8')).toContain('외부 ');
	expect(response.status).toBe(409);
	expect(await response.json()).toMatchObject({ state: 'rejected', code: 'external' });
	await expect.poll(async () => (await list(hub)).generation, { timeout: 25_000 }).not.toBe(before.generation);
	const after = await list(hub);
	expect(after.decks.find((item) => item.id === 'book')?.title).toBe('밖에서 저장');
	expect(events().filter(([name]) => name === 'build')).toEqual([notices(before)[0], notices(after)[0]]);
	expect(await (await fetch(hub.url + review)).json()).toMatchObject({ state: 'changed' });
	expect((await post(hub, { branch })).status).toBe(409);
});

it.each(['후보와 같은 저장', '다른 파일 저장', '같은 파일의 새 저장', '재개 후 새 저장'])(
	'중단 기록 직후 %s 때문에 브랜치가 움직이지 않으면 이전 라이브를 계속 읽는다', { timeout: 90_000 }, async (situation) => {
		const { root, draft, head, initial, start } = await setup();
		const candidate = title('후보');
		await writeFile(join(draft, file), candidate);
		await commit(draft);
		const replay = situation === '재개 후 새 저장';
		const target = join(root, situation === '다른 파일 저장' ? 'write-tests/two.json' : file);
		const bytes = situation === '후보와 같은 저장' ? candidate : title('밖에서 저장');
		const marker = join(root, '.git/presentation-hub-writer');
		const hook = join(dirname(root), 'before-move.mjs');
		await writeFile(hook, `
			import fs from 'node:fs';
			import { syncBuiltinESMExports } from 'node:module';
			const rename = fs.renameSync;
			fs.renameSync = (from, to) => {
				rename(from, to);
				if (to !== ${JSON.stringify(join(root, journal))}) return;
				fs.renameSync = rename;
				fs.writeFileSync(${JSON.stringify(target)}, ${JSON.stringify(bytes)});
				if (${replay}) rename(${JSON.stringify(marker)}, ${JSON.stringify(marker + '.held')});
			};
			syncBuiltinESMExports();
		`);
		const hub = await start(undefined, hook);
		const before = await list(hub);
		const events = await subscribe(hub, before);
		let response = await post(hub, { branch });
		if (replay) {
			expect(response.status, hub.output()).toBe(503);
			expect((await fetch(hub.url + '/decks.json')).status).toBe(503);
			expect(await head()).toBe(initial);
			await rename(marker + '.held', marker);
			response = await post(hub, { branch });
		}
		expect(await head()).toBe(initial);
		expect(await readFile(target, 'utf8')).toBe(bytes);
		expect(response.status, hub.output()).toBe(409);
		const recorded = await stat(join(root, journal)).then(() => true, (cause) => {
			if (cause.code !== 'ENOENT') throw cause;
			return false;
		});
		expect(await response.json()).toMatchObject({ state: 'rejected', code: recorded ? 'journal' : 'external' });
		expect(await list(hub)).toEqual(before);
		expect((await fetch(hub.url + '/decks/book/present')).status).toBe(200);
		expect(events()).toEqual(notices(before));
		expect(await (await fetch(hub.url + review)).json()).toMatchObject({ state: recorded ? 'blocked' : 'changed' });
		expect((await post(hub, { branch })).status).toBe(409);
		expect(await head()).toBe(initial);
	}
);

it('서버가 처음부터 읽기 전용이면 미확정 응답과 구분한다', async () => {
	const { git, start } = await setup();
	await git('config', 'core.hooksPath', 'local-hooks');
	const hub = await start();
	const disabled = await post(hub, { branch });
	expect(disabled.status).toBe(403);
	expect(await disabled.json()).toMatchObject({ state: 'rejected', code: 'read-only' });
	await list(hub);
});

it('합친 뒤에만 생긴 누락을 먼저 알리고, 양쪽 판에 맞는 확인으로만 반영한다', async () => {
	const { root, draft, git, cli, head, start } = await setup();
	const slide = { id: 'a', scene: 'title', sceneVersion: 1, seed: 1, props: { title: '처음' }, beats: [] };
	const old = { ...slide, id: 'other', scene: 'already-missing' };
	const unused = { ...slide, takes: [
		{ id: 'one', name: '처음', use: true }, { ...slide, id: 'two', name: '지난 모습', scene: 'hidden-card' }
	] };
	await putDeck(root, 'book', deckJson({ id: 'book', title: '책', segments: [unused] }));
	await putDeck(root, 'other', deckJson({ id: 'other', title: '다른 덱', segments: [old] }));
	await commit(root);
	await gitIn(draft)('merge', '--ff-only', 'main');
	const next = deckJson({ id: 'book', title: '책', segments: [unused, { ...slide, id: 'b', scene: 'sample-card' }] });
	await putDeck(draft, 'book', next);
	await putDeck(draft, 'draft-only', deckJson({ id: 'draft-only', title: '실험', segments: [{ ...old, scene: 'missing-in-draft' }] }));
	await commit(draft);
	await git('rm', '-qr', 'scenes/sample-card');
	// 같은 구간 id와 컴포넌트가 라이브의 다른 덱에도 빠져 있다. 책의 경고는 사라지지 않아야 한다.
	await putDeck(root, 'live-only', deckJson({ id: 'live-only', title: '라이브', segments: [{ ...slide, id: 'b', scene: 'sample-card' }] }));
	const before = await commit(root);
	const text = await readFile(join(root, deck));
	const hub = await start();
	const first = await cli(hub, draft);
	expect(first.code, first.output + hub.output()).toBe(1);
	expect(first.output).toMatch(/book.*2번.*sample-card/);
	expect(first.output).toContain('최근 삭제');
	expect(first.output).not.toMatch(/already-missing|hidden-card|draft-only|live-only/);
	const confirmation = (output: string) => {
		const token = output.match(/--confirm-missing ([0-9a-f]{64})/)?.[1];
		if (!token) throw new Error(output);
		return token;
	};
	const token = confirmation(first.output);
	expect(await head()).toBe(before);
	expect(await readFile(join(root, deck))).toEqual(text);
	expect((await post(hub, { branch, confirmMissing: true })).status).toBe(400);

	await writeFile(join(draft, 'write-tests', 'two.json'), title('다음 실험'));
	await commit(draft);
	const changed = await cli(hub, draft, '--confirm-missing', token);
	expect(changed.code).toBe(1);
	expect(await head()).toBe(before);
	const latest = confirmation(changed.output);
	expect(latest).not.toBe(token);
	expect((await save(hub, await etag(hub))).status).toBe(204);
	const saved = await head();
	expect(saved).not.toBe(before);
	const stale = await cli(hub, draft, '--confirm-missing', latest);
	expect(stale.code).toBe(1);
	expect(await head()).toBe(saved);
	expect(await readFile(join(root, deck))).toEqual(text);
	const agreed = confirmation(stale.output);
	expect(agreed).not.toBe(latest);
	const result = await cli(hub, draft, '--confirm-missing', agreed);
	expect(result.code, result.output + hub.output()).toBe(0);
	expect(await readFile(join(root, deck), 'utf8')).toBe(next);
}, 180_000);
