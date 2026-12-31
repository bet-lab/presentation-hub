/** 실제 adapter-node와 예제에서 만든 로컬 Git만 쓴다. 사용자 설정이나 원격을 쓰지 않는다. */
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, stat, symlink, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it, vi } from 'vitest';
import { inWriteQueue } from '../../src/platform/write-queue.server.ts';
import { createExperimentOwner, prepareWriter, HUB_COMMAND_VERSION } from '../../src/slices/content-landing/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { HUB, tempDir } from '../helpers/build.ts';
import { builderBarrier } from '../helpers/builder-barrier.ts';
import { cleanAll } from '../helpers/clean-all.ts';
import { contentRepo, gitIn, setAsideExampleLibrary } from '../helpers/content-repo.ts';
import { startHub, type Hub } from '../helpers/hub.ts';

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
	vi.unstubAllEnvs();
	await cleanAll(cleanup.splice(0).reverse());
});

const api = '/api/library';
const item = '/items/site-sea';
const statement = '/statements/large';
const group = '/sets/sea';
const file = 'library' + item + '.json';
const said = 'library' + statement + '.json';
const made = { at: '2026-12-20T00:00:00Z', how: '직접 제작' };
const site = {
	v: 1, kind: 'site', id: 'site-sea', title: '바다', collected: made, tags: [], media: [],
	rights: { note: '직접 제작' }, notes: '수집 노트'
};
const guess = { v: 1, id: 'large', text: '제목을 크게', basis: 'guess', scope: 'sea', state: 'open' };
const source = JSON.stringify(site, null, 2) + '\n';
const firstTag = '"' + createHash('sha256').update(source).digest('hex') + '"';

async function fixture() {
	const isolated = await tempDir('ph-library-env-');
	cleanup.push(isolated.cleanup);
	vi.stubEnv('HOME', isolated.dir);
	vi.stubEnv('XDG_CONFIG_HOME', isolated.dir);
	const repo = await contentRepo();
	cleanup.push(repo.cleanup);
	const { root, git } = repo;
	const home = dirname(root);
	const at = (path: string) => join(root, path);
	await setAsideExampleLibrary(repo);
	// 검사는 예제 덱까지 그대로 실행하되 이 시험에서 장면을 따로 촬영하지 않는다.
	await unlink(at('scenes/sample-card/preview.json'));
	for (const part of ['items', 'sets', 'statements']) await mkdir(at('library/' + part), { recursive: true });
	await writeFile(at(file), source);
	await writeFile(at(said), JSON.stringify(guess));
	await writeFile(at('library' + group + '.json'), JSON.stringify({
		v: 1, id: 'sea', name: '바다', about: [['독자', '학생']], members: [{ item: site.id }], created: made
	}));
	await writeFile(at('library/reasons.json'), JSON.stringify({ v: 1, like: ['명료함'], dislike: ['혼잡함'] }));
	await git('add', '-A');
	await git('commit', '-qm', '참고 자료');
	const head = async () => (await git('rev-parse', 'HEAD')).trim();
	const initial = await head();
	const start = async (content = root, nodeArgs?: string[], env: Record<string, string> = {}) => {
		const hub = await startHub({
			content, nodeArgs, env: { HOME: home, XDG_CONFIG_HOME: home, pnpm_config_offline: 'true', HUB_AUTOSAVE_MS: '120000', ...env }
		});
		cleanup.push(hub.close);
		return hub;
	};
	const startWithBarrier = async () => {
		const barrier = await builderBarrier();
		cleanup.push(barrier.cleanup);
		const loader = fileURLToPath(new URL('../helpers/swap-builder.ts', import.meta.url));
		const hub = await start(root, ['--import', loader], { PH_TEST_BUILDER: barrier.builderJs });
		cleanup.push(barrier.open);
		expect((await fetch(hub.url + '/decks.json')).status).toBe(200);
		return { hub, barrier };
	};
	return { ...repo, at, head, initial, start, startWithBarrier };
}

function put(hub: Hub, path: string, tag: string | null, patch: unknown, origin = hub.url) {
	const headers = new Headers({ origin, 'content-type': 'application/json' });
	if (tag !== null) headers.set('if-match', tag);
	return fetch(hub.url + path, { method: 'PUT', headers, body: typeof patch === 'string' ? patch : JSON.stringify(patch) });
}

/** 새 파일은 그 이름이 아직 없을 때만 만든다. */
function create(hub: Hub, path: string, body: unknown, headers: Record<string, string> = { 'if-none-match': '*' }) {
	return fetch(hub.url + api + path, {
		method: 'POST', headers: { origin: hub.url, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body)
	});
}

async function get(hub: Hub, path: string) {
	const response = await fetch(hub.url + path);
	expect(response.status, hub.output() + ' ' + path).toBe(200);
	const tag = response.headers.get('etag');
	if (!tag) throw new Error('원문 태그가 없습니다.');
	const text = await response.text();
	expect(tag).toBe('"' + createHash('sha256').update(text).digest('hex') + '"');
	expect(response.headers.get('cache-control')).toBe('no-store');
	return { text, tag, value: JSON.parse(text) };
}

it('목록과 각 원문만 열고 주소·출처·태그·키·허용 칸을 확인한 뒤 저장한다', async () => {
	const { head, initial, start, at } = await fixture();
	const hub = await start();
	const list = await fetch(hub.url + api);
	expect(await list.json(), hub.output()).toMatchObject({
		themeIssues: [],
		writable: true, items: [site], sets: [{ id: 'sea' }], statements: [guess], reasons: { like: ['명료함'] }
	});
	expect(await get(hub, api + item)).toMatchObject({ tag: firstTag, text: source });
	const headers = await fetch(hub.url + api + item, { method: 'HEAD' });
	expect(headers.headers.get('etag')).toBe(firstTag);
	expect(await headers.text()).toBe('');
	expect((await get(hub, api + group)).value.id).toBe('sea');
	expect((await get(hub, api + '/reasons')).value.dislike).toEqual(['혼잡함']);
	for (const path of ['/' + file, '/library' + item, api + item + '.json', api + item + '%2Fsecret', api + '/notes/site-sea']) {
		const response = await fetch(hub.url + path);
		expect(response.status, path).toBe(404);
		expect(await response.text()).not.toContain(site.notes);
	}
	const save = (tag: string | null) => put(hub, api + item, tag, { favorite: true });
	expect((await save(null)).status).toBe(428);
	for (const bad of ['*', 'W/' + firstTag, firstTag + ', ' + firstTag]) expect((await save(bad)).status).toBe(412);
	expect((await put(hub, api + item, firstTag, {}, 'https://other.example')).status).toBe(403);
	expect((await put(hub, api + item, firstTag, { marks: { note: 'a'.repeat(65536) } })).status).toBe(413);
	expect((await put(hub, api + group, firstTag, { add: { item: site.id } })).status).toBe(412);
	expect((await put(hub, api + '/reasons', firstTag, {})).status).toBe(405);
	expect((await create(hub, item, { name: '묶음' })).status).toBe(405);
	expect((await put(hub, api + item, firstTag, '{"marks":{"like":true,"like":false}}')).status).toBe(400);
	expect((await put(hub, api + item, firstTag, { notes: '변경' })).status).toBe(422);
	expect((await put(hub, api + statement, (await get(hub, api + statement)).tag, { basis: 'said' })).status).toBe(422);
	await writeFile(at(file), source + ' ');
	expect((await get(hub, api + item)).text).toBe(source);
	expect(await (await fetch(hub.url + api)).json()).toMatchObject({ writable: false, held: true });
	expect((await save(firstTag)).status).toBe(409);
	expect(await readFile(at(file), 'utf8')).toBe(source + ' ');
	expect(await head()).toBe(initial);
});

it('같은 파일은 먼저 온 한 건만, 다른 파일은 직전 커밋 위에 저장하고 알린다', async () => {
	const { git, initial, start } = await fixture();
	const hub = await start();
	const before = await get(hub, api + statement);
	const reader = (await fetch(hub.url + '/events', { signal: AbortSignal.timeout(50_000) })).body?.getReader();
	if (!reader) throw new Error('바뀜 알림을 열 수 없습니다.');
	try {
		const patch = { marks: { like: true, reasons: ['명료함'], note: '판정 메모' }, favorite: true };
		const both = await Promise.all([put(hub, api + item, firstTag, patch), put(hub, api + item, firstTag, patch)]);
		expect(both.map((r) => r.status).sort(), hub.output()).toEqual([204, 412]);
		let events = '';
		while (!events.includes('event: library\n')) {
			const chunk = await reader.read();
			if (chunk.done) throw new Error('알림이 끊겼습니다.');
			events += new TextDecoder().decode(chunk.value);
		}
		expect((await get(hub, api + item)).value).toMatchObject({ ...site, ...patch });
	} finally {
		await reader.cancel();
	}
	expect((await put(hub, api + statement, before.tag, { state: 'rejected' })).status).toBe(204);
	const rejected = await get(hub, api + statement);
	expect(rejected.value.state).toBe('rejected');
	expect((await put(hub, api + statement, rejected.tag, { text: '제목을 작게' })).status).toBe(204);
	expect((await get(hub, api + statement)).value).toEqual({ ...guess, text: '제목을 작게', state: 'confirmed' });
	expect((await git('rev-list', '--count', initial + '..HEAD')).trim()).toBe('3');
	expect((await git('diff', '--name-only', 'HEAD~3', 'HEAD~2')).trim()).toBe(file);
	expect((await git('diff', '--name-only', 'HEAD~2', 'HEAD')).trim()).toBe(said);
	expect(await git('status', '--porcelain')).toBe('');
});

it('두 탭이 서로 다른 이유를 적어 저장하면 판정과 이유 목록이 한 커밋에 들어가고 먼저 더한 낱말도 남는다', async () => {
	const { git, initial, start, at } = await fixture();
	const other = { ...site, id: 'site-hill', title: '언덕' };
	const text = JSON.stringify(other);
	await writeFile(at('library/items/site-hill.json'), text);
	await git('add', 'library/items/site-hill.json');
	await git('commit', '-qm', '항목 더하기');
	const hub = await start();
	const tag = '"' + createHash('sha256').update(text).digest('hex') + '"';
	const patch = (word: string) => ({ marks: { like: true, reasons: [word] }, newReasons: [word] });
	const both = await Promise.all([
		put(hub, api + item, firstTag, patch('첫인상')), put(hub, api + '/items/site-hill', tag, patch('넓은 여백'))
	]);
	expect(both.map((r) => r.status), hub.output()).toEqual([204, 204]);
	const { value } = await get(hub, api + '/reasons');
	expect(value.like.toSorted()).toEqual(['넓은 여백', '명료함', '첫인상']);
	expect(value.dislike).toEqual(['혼잡함']);
	expect((await git('rev-list', '--count', initial + '..HEAD')).trim()).toBe('3');
	expect((await git('diff', '--name-only', 'HEAD~1', 'HEAD')).trim().split('\n')).toHaveLength(2);

	// 먼저 저장된 판정 위에 이유를 더하려던 탭은 다시 읽어야 한다. 이유 목록도 그대로다.
	const before = await git('rev-parse', 'HEAD');
	expect((await put(hub, api + item, firstTag, patch('늦은 이유'))).status).toBe(412);
	expect((await put(hub, api + item, (await get(hub, api + item)).tag, { marks: { reasons: ['밝히지 않은 이유'] } })).status).toBe(422);
	expect(await git('rev-parse', 'HEAD')).toBe(before);
	expect(await git('status', '--porcelain')).toBe('');
});

it('두 탭이 같은 묶음을 함께 고치면 먼저 온 한 건만 저장하고, 뒤의 탭은 새 원문을 읽어야 이웃이 넣은 참고 뒤에 더한다', async () => {
	const { git, initial, start, at } = await fixture();
	for (const id of ['site-hill', 'site-lake']) await writeFile(at('library/items/' + id + '.json'), JSON.stringify({ ...site, id }));
	await git('add', 'library');
	await git('commit', '-qm', '항목 더하기');
	const hub = await start();
	const before = await get(hub, api + group);
	const members = async () => (await get(hub, api + group)).value.members;
	const add = (id: string, tag: string) => put(hub, api + group, tag, { add: { item: id } });

	const both = await Promise.all([add('site-hill', before.tag), add('site-lake', before.tag)]);
	expect(both.map((r) => r.status).sort(), hub.output()).toEqual([204, 412]);
	const [first, second] = both[0].status === 204 ? ['site-hill', 'site-lake'] : ['site-lake', 'site-hill'];
	const middle = await get(hub, api + group);
	expect(middle.value).toEqual({ ...before.value, members: [...before.value.members, { item: first }] });
	expect((await add(second, middle.tag)).status).toBe(204);
	const filled = [...before.value.members, { item: first }, { item: second }];
	expect(await members()).toEqual(filled);

	// 두 탭이 같은 원문에서 서로 다른 자리를 빼도 낡은 순번으로 이웃을 지우지 않는다.
	const { tag } = await get(hub, api + group);
	const drop = (id: string, place: number) => put(hub, api + group, tag, { remove: { item: id }, at: place });
	const drops = await Promise.all([drop(first, filled.length - 2), drop(second, filled.length - 1)]);
	expect(drops.map((r) => r.status).sort()).toEqual([204, 412]);
	expect(await members()).toHaveLength(filled.length - 1);
	expect((await put(hub, api + group, (await get(hub, api + group)).tag, { remove: { item: 'site-none' }, at: 0 })).status).toBe(422);

	// 같은 이름으로 함께 만들어도 파일은 하나만 생기고, 이미 있는 묶음은 덮지 않는다.
	const made = await Promise.all(['첫째', '둘째'].map((name) => create(hub, '/sets/new', { name, add: { item: site.id } })));
	expect(made.map((r) => r.status).sort()).toEqual([201, 412]);
	const winner = made.find((r) => r.status === 201)!;
	const stored = await get(hub, api + '/sets/new');
	expect(winner.headers.get('etag')).toBe(stored.tag);
	expect(await winner.json()).toEqual(stored.value);
	expect(stored.value.members).toEqual([{ item: site.id }]);
	expect((await create(hub, group, { name: '덮기' })).status).toBe(412);
	expect((await create(hub, '/sets/other', { name: '조건 없음' }, {})).status).toBe(428);
	expect((await create(hub, '/sets/other', { name: ' ' })).status).toBe(422);
	expect((await git('rev-list', '--count', initial + '..HEAD')).trim()).toBe('5');
	expect((await git('diff', '--name-only', 'HEAD~4', 'HEAD')).trim().split('\n')).toEqual(['library/sets/new.json', 'library/sets/sea.json']);
	expect(await git('status', '--porcelain')).toBe('');
});

const command = (hub: Hub, endpoint: string, payload: object) => fetch(hub.url + '/api/hub/' + endpoint, {
	method: 'POST', headers: { origin: hub.url, 'content-type': 'application/json', 'x-hub-command-version': HUB_COMMAND_VERSION },
	body: JSON.stringify(payload)
});

it('반영 검사 중 다른 판정을 먼저 저장하고 합친 뒤에는 낡은 항목 태그를 거절한다', async () => {
	const { startWithBarrier, git, addWorktree } = await fixture();
	const draft = await addWorktree('outside', 'feature/sea');
	await writeFile(join(draft, file), JSON.stringify({ ...site, title: '다른 바다' }));
	await gitIn(draft)('commit', '-qam', '항목 고치기');
	const merged = (await gitIn(draft)('rev-parse', 'HEAD')).trim();
	const { hub, barrier } = await startWithBarrier();
	const before = await get(hub, api + statement);
	const builds = await barrier.starts();
	await barrier.hold();
	const landing = command(hub, 'land', { branch: 'feature/sea' });
	await barrier.started(builds + 1);
	const keep = put(hub, api + statement, before.tag, { state: 'confirmed' });
	await barrier.started(builds + 2);
	await barrier.release(builds + 2);
	expect((await keep).status, hub.output()).toBe(204);
	const saved = (await git('rev-parse', 'HEAD')).trim();
	await barrier.open();
	expect((await landing).status, hub.output()).toBe(200);
	expect((await put(hub, api + item, firstTag, { favorite: true })).status).toBe(412);
	expect((await git('log', '-1', '--format=%P')).trim()).toBe(saved + ' ' + merged);
	expect((await get(hub, api + item)).value).toEqual({ ...site, title: '다른 바다' });
	expect((await get(hub, api + statement)).value.state).toBe('confirmed');
	expect(await git('status', '--porcelain')).toBe('');
});

function hubExperiment(root: string) {
	return inWriteQueue(async () => {
		const live = await prepareWriter({ contentRoot: root, hubRoot: HUB }, { readCheckout });
		if ('message' in live) throw new Error(live.message);
		const owner = createExperimentOwner(HUB, { readCheckout, prepare: async () => true, resolving: async () => false });
		const found = await owner.take(live, 'paper', 'hub');
		if ('message' in found) throw new Error(found.message);
		return found;
	});
}

it('바깥 워크트리와 인수한 작업 사본에서는 미저장 원문까지 읽고 허브 소유일 때만 실험에 저장한다', async () => {
	const { root, startWithBarrier, initial, head, addWorktree } = await fixture();
	const outside = await addWorktree('outside', 'manual');
	const tree = await hubExperiment(root);
	const { hub, barrier } = await startWithBarrier();
	const prefix = '/api/w/paper/library';
	const state = async () => (await fetch(hub.url + prefix)).json();
	expect(await state(), hub.output()).toMatchObject({ writable: true });
	const git = gitIn(tree.root);
	const base = await git('rev-parse', 'HEAD');
	const patch = { favorite: true };
	const drops = join(tree.commonDir, 'presentation-hub-drops');
	await mkdir(drops, { recursive: true });
	for (const path of [join(tree.gitDir, 'hub-catchup.json'), join(tree.gitDir, 'hub-media-add.json'), join(drops, tree.name)]) {
		await writeFile(path, '중단', { flag: 'wx' });
		expect((await fetch(hub.url + prefix)).status).toBe(503);
		expect((await put(hub, prefix + item, firstTag, patch)).status).toBe(409);
		expect(await readFile(path, 'utf8')).toBe('중단');
		expect(await git('rev-parse', 'HEAD')).toBe(base);
		await unlink(path);
	}
	// 저장이 고정한 후보를 검사하는 중에 인수를 요청한다. 인수는 저장이 끝난 그 판을 받아야 한다.
	const builds = await barrier.starts();
	await barrier.hold();
	const saving = put(hub, prefix + item, firstTag, patch);
	await barrier.started(builds + 1);
	const taking = command(hub, 'experiment', { action: 'try', name: 'paper' });
	await barrier.open();
	expect((await saving).status, hub.output()).toBe(204);
	const taken = await taking;
	expect(taken.status, hub.output()).toBe(200);
	expect(await taken.json()).toMatchObject({ owner: 'files', commit: (await git('rev-parse', 'HEAD')).trim() });
	expect(await git('rev-parse', 'HEAD^')).toBe(base);
	const saved = await get(hub, prefix + item);
	expect(saved.value.favorite).toBe(true);
	expect((await put(hub, prefix + item, saved.tag, { favorite: false })).status).toBe(403);
	for (const [name, folder] of [['paper', tree.root], ['outside', outside]]) {
		const apiRoot = '/api/w/' + name + '/library';
		const body = JSON.stringify({ ...site, title: '직접 고친 ' + name });
		await writeFile(join(folder, file), body);
		expect(await (await fetch(hub.url + apiRoot)).json()).toMatchObject({ writable: false });
		const view = await get(hub, apiRoot + item);
		expect(view.text).toBe(body);
		expect((await put(hub, apiRoot + item, view.tag, patch)).status).toBe(403);
		expect(await readFile(join(folder, file), 'utf8')).toBe(body);
	}
	expect(await head()).toBe(initial);
	expect((await fetch(hub.url + '/api/w/missing/library')).status).toBe(404);
	const hook = join(tree.commonDir, 'hooks/pre-commit');
	await rename(hook, hook + '.old');
	await fetch(hub.url + prefix);
	expect(await (await fetch(hub.url + api)).json()).toMatchObject({ writable: false, held: false });
	await expect(stat(hook)).rejects.toMatchObject({ code: 'ENOENT' });
});

it('읽기 전용으로 시작해도 실험별 중단 기록과 끊긴 링크만 조회를 막고 외부 사본은 계속 읽는다', async () => {
	const { root, git, addWorktree, start } = await fixture();
	const outside = await addWorktree('outside', 'manual');
	const draft = JSON.stringify({ ...site, title: '외부 편집' });
	await writeFile(join(outside, file), draft);
	const tree = await hubExperiment(root);
	await git('config', '--local', 'core.hooksPath', 'custom-hooks');
	const hub = await start();
	const prefix = '/api/w/paper/library';
	const drops = join(tree.commonDir, 'presentation-hub-drops');
	await mkdir(drops, { recursive: true });
	const journal = join(tree.gitDir, 'hub-collect.json');
	await symlink(join(tree.gitDir, 'missing'), journal);
	expect((await fetch(hub.url + prefix)).status).toBe(503);
	expect((await get(hub, '/api/w/outside/library' + item)).text).toBe(draft);
	await unlink(journal);
	const records = [
		join(tree.gitDir, 'hub-catchup.json'), join(tree.gitDir, 'hub-media-add.json'),
		join(tree.gitDir, 'hub-write.json'), join(drops, tree.name)
	];
	for (const path of records) {
		await writeFile(path, '중단', { flag: 'wx' });
		expect((await fetch(hub.url + prefix + item)).status).toBe(503);
		expect(await readFile(path, 'utf8')).toBe('중단');
		await unlink(path);
	}
	expect(await (await fetch(hub.url + prefix)).json()).toMatchObject({ writable: false, items: [site] });
	expect((await put(hub, prefix + item, firstTag, { favorite: true })).status).toBe(403);
	await hub.close();

	const direct = await start(tree.root);
	expect((await get(direct, api + item)).text).toBe(source);
	await writeFile(journal, '중단', { flag: 'wx' });
	expect((await fetch(direct.url + api)).status).toBe(503);
	await unlink(journal);
	await gitIn(tree.root)('symbolic-ref', 'HEAD', 'refs/heads/unborn');
	expect((await fetch(direct.url + api)).status).toBe(503);
});

it('Git 밖의 예제는 읽기만 하고 링크를 파일로 따라가지 않는다', async () => {
	const { root, start, at } = await fixture();
	const example = join(dirname(root), 'example');
	await mkdir(example);
	await rename(at('library'), join(example, 'library'));
	const hub = await start(example);
	expect(await (await fetch(hub.url + api)).json()).toMatchObject({ writable: false, held: false });
	expect((await get(hub, api + item)).text).toBe(source);
	expect((await put(hub, api + item, firstTag, { favorite: true })).status).toBe(403);
	await rename(join(example, file), at('original'));
	await symlink(at('original'), join(example, file));
	const refused = await fetch(hub.url + api + item);
	expect(refused.status).toBe(422);
	expect(await refused.text()).not.toContain(site.notes);
});

/** 이 시험의 서버만 Git이 브랜치를 옮기기 직전 또는 직후 종료한다. 저장 기록과 두 커밋은 실제 서비스가 만든다. */
function stopAtMove(when: 'before' | 'after', branch: 'main' | 'paper' = 'main') {
	const module = `
		import child from 'node:child_process';
		import { syncBuiltinESMExports } from 'node:module';
		process.env.HUB_TEST_DIRECT_GIT = '1';
		child.execFile = new Proxy(child.execFile, {
			apply(run, self, input) {
				const [file, args, options, done] = input;
				if (file !== 'git' || !args.includes('update-ref') || !args.includes('refs/heads/${branch}')) {
					return Reflect.apply(run, self, input);
				}
				if ('${when}' === 'before') process.exit(79);
				return run(file, args, options, (error, ...result) => {
					if (!error) process.exit(79);
					done(error, ...result);
				});
			}
		});
		syncBuiltinESMExports();
	`;
	return ['--import', 'data:text/javascript,' + encodeURIComponent(module)];
}

it.each(['before', 'after'] as const)('브랜치 이동 %s 중단 뒤에는 파일과 인덱스가 HEAD와 일치한다', async (when) => {
	const { root, at, initial, git, head, start } = await fixture();
	const hub = await start(root, stopAtMove(when));
	const journal = at('.git/hub-write.json');
	await expect(put(hub, api + item, firstTag, { favorite: true })).rejects.toThrow();
	const record = JSON.parse(await readFile(journal, 'utf8'));
	expect(record).toMatchObject({ from: initial, paths: [file] });
	expect(await head()).toBe(when === 'before' ? initial : record.to);
	expect(await readFile(at(file), 'utf8')).toBe(source);
	const restarted = await start();
	const current = await get(restarted, api + item);
	expect(current.value.favorite).toBe(when === 'before' ? undefined : true);
	expect(await readFile(at(file), 'utf8')).toBe(current.text);
	expect(await git('show', ':' + file)).toBe(current.text);
	expect(await git('show', 'HEAD:' + file)).toBe(current.text);
	expect((await git('rev-list', '--count', initial + '..HEAD')).trim()).toBe(when === 'before' ? '0' : '1');
	expect(await git('status', '--porcelain')).toBe('');
	await expect(stat(journal)).rejects.toMatchObject({ code: 'ENOENT' });
});

it('실험 저장이 끊겨도 인수 전에 허브 소유 실험의 인덱스와 파일을 복구한다', async () => {
	const { root, start, initial, head } = await fixture();
	const tree = await hubExperiment(root);
	const git = gitIn(tree.root);
	const path = '/api/w/paper/library' + item;
	const before = await git('rev-parse', 'HEAD');
	const hub = await start(root, stopAtMove('after', 'paper'));
	await expect(put(hub, path, firstTag, { favorite: true })).rejects.toThrow();
	const journal = join(tree.gitDir, 'hub-write.json');
	expect(JSON.parse(await readFile(journal, 'utf8'))).toMatchObject({ paths: [file] });
	expect(await readFile(join(tree.root, file), 'utf8')).toBe(source);
	const restarted = await start();
	const saved = await get(restarted, path);
	expect(saved.value.favorite).toBe(true);
	expect(await readFile(join(tree.root, file), 'utf8')).toBe(saved.text);
	expect(await git('rev-parse', 'HEAD^')).toBe(before);
	expect(await git('status', '--porcelain')).toBe('');
	await expect(stat(journal)).rejects.toMatchObject({ code: 'ENOENT' });
	expect(await head()).toBe(initial);
});

it('같은 내용 리포의 연결된 main에는 저장하고 다른 체크아웃은 그대로 둔다', async () => {
	const { git, root, initial, start } = await fixture();
	await git('branch', '-m', 'base');
	const linked = join(dirname(root), 'linked');
	await git('worktree', 'add', '-qb', 'main', linked, 'base');
	const hub = await start(linked);
	expect(await (await fetch(hub.url + api)).json(), hub.output()).toMatchObject({ writable: true });
	expect((await put(hub, api + item, firstTag, { favorite: true })).status, hub.output()).toBe(204);
	expect((await git('rev-parse', 'main^')).trim()).toBe(initial);
	expect((await git('rev-parse', 'HEAD')).trim()).toBe(initial);
	expect((await get(hub, api + item)).value.favorite).toBe(true);
	expect(await gitIn(linked)('status', '--porcelain')).toBe('');
});
