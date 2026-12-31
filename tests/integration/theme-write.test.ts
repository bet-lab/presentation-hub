/** 빌드한 서버로 첫 저장·동시 인수·중단을 일으켜 Git과 HTTP가 같은 판을 보는지 확인한다. */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, symlink, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { inWriteQueue } from '../../src/platform/write-queue.server.ts';
import { createExperimentOwner, prepareWriter } from '../../src/slices/content-landing/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { HUB } from '../helpers/build.ts';
import { builderBarrier } from '../helpers/builder-barrier.ts';
import { gitIn } from '../helpers/content-repo.ts';
import type { Hub } from '../helpers/hub.ts';
import { cli, fixture, ink, meta, old, post, put, site, tokens } from './theme-fixture.ts';

const api = '/api/themes';
const tagOf = (text: string) => '"' + createHash('sha256').update(text).digest('hex') + '"';
async function get(hub: Hub, path: string) {
	const response = await fetch(hub.url + path);
	const text = await response.text();
	expect(response.status, path + text + hub.output()).toBe(200);
	const tag = response.headers.get('etag');
	if (!tag) throw new Error('파일 태그가 없습니다.');
	expect(tag).toMatch(/^"[a-f0-9]{64}"$/);
	expect(response.headers.get('cache-control')).toBe('no-store');
	return { tag, text, value: JSON.parse(text) };
}

function save(hub: Hub, path: string, tag: string | null, patch: unknown, origin = hub.url) {
	const headers = new Headers({ origin, 'content-type': 'application/json' });
	if (tag) headers.set('if-match', tag);
	return fetch(hub.url + path, { method: 'PUT', headers, body: typeof patch === 'string' ? patch : JSON.stringify(patch) });
}

async function notified(hub: Hub, prefix: string, change: () => Promise<void>) {
	const stream = await fetch(hub.url + prefix + '/events', { signal: AbortSignal.timeout(60_000) });
	expect(stream.status, hub.output()).toBe(200);
	const reader = stream.body?.getReader();
	if (!reader) throw new Error('알림을 열지 못했습니다.');
	try {
		await change();
		let received = '';
		while (!received.includes('event: library\n')) {
			const event = await reader.read();
			if (event.done) throw new Error('알림이 끊겼습니다.');
			received += new TextDecoder().decode(event.value);
		}
		expect(received.match(/event: library\n/g)).toHaveLength(1);
	} finally {
		await reader.cancel();
	}
}

async function blockedBuilder(repo: Awaited<ReturnType<typeof fixture>>) {
	const barrier = await builderBarrier();
	repo.close.push(barrier.cleanup);
	const loader = fileURLToPath(new URL('../helpers/swap-builder.ts', import.meta.url));
	const hub = await repo.start(repo.root, ['--import', loader], { PH_TEST_BUILDER: barrier.builderJs });
	repo.close.push(barrier.open);
	expect((await fetch(hub.url + '/decks.json')).status).toBe(200);
	return { hub, barrier };
}

async function experiment(root: string) {
	return inWriteQueue(async () => {
		const live = await prepareWriter({ contentRoot: root, hubRoot: HUB }, { readCheckout });
		if ('message' in live) throw new Error(live.message);
		const owner = createExperimentOwner(HUB, { readCheckout, prepare: async () => true, resolving: async () => false });
		const tree = await owner.take(live, 'paper', 'hub');
		if ('message' in tree) throw new Error(tree.message);
		return tree;
	});
}

describe('테마의 조건부 저장', { timeout: 120_000 }, () => {
	it('기존 출처 오류와 무관한 참고 메모·판정은 라이브와 허브 실험에 각각 저장하고 오래된 원문은 거절한다', async () => {
		const repo = await fixture();
		await put(repo.root, ink, { ...meta, sources: [{ item: 'site-gone', took: '간격' }] });
		await repo.git('commit', '-qam', '이미 사라진 출처');
		const tree = await experiment(repo.root);
		const hub = await repo.start();
		for (const [prefix, root] of [['/api', repo.root], ['/api/w/paper', tree.root]]) {
			const library = prefix + '/library';
			const path = library + '/items/' + site.id;
			const original = await get(hub, path);
			expect(original.tag).toBe(tagOf(original.text));
			const theme = await get(hub, prefix + '/themes/old');
			const git = gitIn(root);
			const before = await git('rev-parse', 'HEAD');
			const list = await (await fetch(hub.url + library)).json();
			expect(list).toMatchObject({
				writable: true, themeIssues: [{ file: ink, path: '/sources/0/item', rule: 'theme-source' }]
			});
			const patch = { marks: { like: true, note: prefix }, favorite: true };
			const response = await save(hub, path, original.tag, patch);
			expect(response.status, await response.text() + hub.output()).toBe(204);
			expect((await get(hub, path)).value).toEqual({ ...site, ...patch });
			expect((await save(hub, path, original.tag, { favorite: false })).status).toBe(412);
			expect((await save(hub, prefix + '/themes/old', theme.tag, { status: 'adopted' })).status).toBe(422);
			expect((await git('diff', '--name-only', before.trim(), 'HEAD')).trim()).toBe('library/items/site-paper.json');
			expect(await git('status', '--porcelain')).toBe('');
		}
		await cli(hub, repo.dir, 0, 'try', 'paper');
		const path = '/api/w/paper/library/items/' + site.id;
		expect((await save(hub, path, (await get(hub, path)).tag, { favorite: false })).status).toBe(403);
		expect(await cli(hub, tree.root, 1, 'check')).toContain('[theme-source] ' + ink + '#/sources/0/item');
	});

	it('기본 테마와 구형 테마의 읽기는 파일을 만들지 않는다. 경로·출처·태그와 편집 칸을 검사한다', async () => {
		const { root, head, initial, start } = await fixture();
		const hub = await start();
		const list = await (await fetch(hub.url + api)).json();
		expect(list, hub.output()).toMatchObject({ writable: true, issues: [], themes: [
			{ id: 'default', status: 'adopted' }, meta, { id: 'old', status: 'adopted' }
		] });
		const library = await (await fetch(hub.url + '/api/library')).json();
		expect(library.usage).toEqual(list.usage);
		expect(library.decks).toEqual([{ id: 'book', theme: 'ink', title: '책' }]);
		expect(library.usage).toContainEqual({
			item: site.id, themes: [{ id: 'ink', direct: true, via: ['asset-paper'] }], decks: ['book']
		});
		expect(JSON.stringify(library)).not.toContain('PRIVATE_NOTES');
		const basic = await get(hub, api + '/default');
		const legacy = await get(hub, api + '/old');
		expect(legacy.value).toMatchObject({ id: 'old', status: 'adopted', sources: [], reinterpret: [] });
		expect(legacy.tag).not.toBe(basic.tag);
		expect(legacy.tag).not.toBe(tagOf(legacy.text));
		expect(existsSync(join(root, old))).toBe(false);
		const change = { status: 'retired' };
		expect((await save(hub, api + '/default', basic.tag, change)).status).toBe(403);
		const path = api + '/ink';
		const current = await get(hub, path);
		expect(current.tag).toBe(tagOf(await readFile(join(root, ink), 'utf8')));
		expect((await fetch(hub.url + path, { method: 'HEAD' })).headers.get('etag')).toBe(current.tag);
		for (const id of ['none', 'ink.json', 'ink%2Ftheme.json', 'ink%5Cfile', 'ink---other']) {
			expect((await fetch(hub.url + api + '/' + id)).status).toBe(404);
		}
		expect((await save(hub, path, null, change)).status).toBe(428);
		for (const tag of ['*', 'W/' + current.tag, current.tag + ', ' + current.tag, legacy.tag]) {
			expect((await save(hub, path, tag, change)).status).toBe(412);
		}
		expect((await save(hub, path, current.tag, change, 'https://other.example')).status).toBe(403);
		expect((await save(hub, path, current.tag, '{"marks":{"like":true,"like":false}}')).status).toBe(400);
		for (const patch of [{ favorite: true }, { set: 'one' }, { sources: [] }, { marks: { reasons: ['혼잡함'] } }]) {
			expect((await save(hub, path, current.tag, patch)).status).toBe(422);
		}
		expect(await head()).toBe(initial);
	});

	it('첫 저장 둘 중 하나만 커밋하고 알린다. 다른 파일의 태그는 유지하고 판정의 방향·상태만 고친다', async () => {
		const { start, git, initial, root } = await fixture();
		const hub = await start();
		const oldPath = api + '/old';
		const before = await get(hub, oldPath);
		const path = api + '/ink';
		const original = await get(hub, path);
		const generation = async () => (await (await fetch(hub.url + '/decks.json')).json()).generation;
		const previous = await generation();
		await notified(hub, '', async () => {
			const result = await Promise.all(['처음', '나중'].map((note) => save(hub, oldPath, before.tag, { marks: { note } })));
			expect(result.map((response) => response.status).sort(), hub.output()).toEqual([204, 412]);
		});
		const first = await get(hub, oldPath);
		expect(first.value).toMatchObject({ ...before.value, marks: { note: expect.stringMatching(/^(처음|나중)$/) } });
		expect(first.tag).toBe(tagOf(first.text));
		expect(await readFile(join(root, old), 'utf8')).toBe(first.text);
		expect((await save(hub, path, original.tag, { status: 'retired' })).status, hub.output()).toBe(204);
		const retired = await get(hub, path);
		expect(retired.text).toBe(original.text.replace('"candidate"', '"retired"'));
		expect((await save(hub, path, retired.tag, { marks: { like: false } })).status).toBe(204);
		expect((await get(hub, path)).value).toEqual({
			...meta, status: 'retired', marks: { like: false, reasons: [], note: meta.marks.note }
		});
		expect((await fetch(hub.url + '/decks/book/present')).status).toBe(200);
		expect(await generation()).toBe(previous);
		expect((await git('rev-list', '--count', initial + '..HEAD')).trim()).toBe('3');
		expect((await git('diff', '--name-only', initial, 'HEAD')).trim().split('\n')).toEqual([ink, old]);
		expect(await git('status', '--porcelain')).toBe('');
	});

	it.each(['검사 중', '반영 뒤'])('%s 첫 저장과 반영이 서로 먼저 만든 파일을 덮지 않는다', async (when) => {
		const repo = await fixture();
		const draft = join(repo.dir, 'draft');
		await repo.git('worktree', 'add', '-qb', 'branch', draft);
		const added = { v: 1, id: 'old', name: '먼저', status: 'candidate', sources: [], reinterpret: [] };
		await put(draft, old, added);
		await gitIn(draft)('add', old);
		await gitIn(draft)('commit', '-qm', '테마 메타 추가');
		const { hub, barrier } = await blockedBuilder(repo);
		const path = api + '/old';
		const { tag } = await get(hub, path);
		const builds = await barrier.starts();
		await barrier.hold();
		const landing = post(hub, 'land', { branch: 'branch' });
		await barrier.started(builds + 1);
		const store = () => save(hub, path, tag, { marks: { note: '저장' } });
		if (when === '검사 중') {
			const saving = store();
			await barrier.started(builds + 2);
			await barrier.release(builds + 2);
			expect((await saving).status, hub.output()).toBe(204);
			const saved = await repo.head();
			await barrier.open();
			expect((await landing).status, hub.output()).toBe(409);
			expect(await repo.head()).toBe(saved);
			expect((await get(hub, path)).value).toMatchObject({ marks: { note: '저장' } });
			expect(await repo.git('status', '--porcelain')).toBe('');
			return;
		}
		await barrier.open();
		expect((await landing).status, hub.output()).toBe(200);
		expect((await store()).status).toBe(412);
		expect((await get(hub, path)).value).toEqual(added);
		expect(await repo.head()).toBe((await gitIn(draft)('rev-parse', 'HEAD')).trim());
	});

	it('허브 소유 실험만 저장한다. 충돌 기록이 있으면 멈추고 작업 사본을 인수하면 쓰기를 끈다', async () => {
		const repo = await fixture();
		const tree = await experiment(repo.root);
		const { hub, barrier } = await blockedBuilder(repo);
		const prefix = '/api/w/paper/themes';
		const path = prefix + '/ink';
		const { tag } = await get(hub, path);
		const check = async () => (await (await fetch(hub.url + prefix)).json()).writable;
		expect(await check()).toBe(true);
		for (const record of ['hub-catchup.json', 'hub-media-add.json']) {
			const name = join(tree.gitDir, record);
			await writeFile(name, '중단', { flag: 'wx' });
			expect((await fetch(hub.url + path)).status).toBe(503);
			expect((await save(hub, path, tag, { status: 'adopted' })).status).toBe(409);
			expect(await readFile(name, 'utf8')).toBe('중단');
			await unlink(name);
		}
		const builds = await barrier.starts();
		await barrier.hold();
		const saving = save(hub, path, tag, { status: 'retired' });
		await barrier.started(builds + 1);
		const taking = post(hub, 'experiment', { action: 'try', name: 'paper' });
		await barrier.open();
		expect((await saving).status, hub.output()).toBe(204);
		expect(await (await taking).json()).toMatchObject({
			owner: 'files', commit: (await gitIn(tree.root)('rev-parse', 'HEAD')).trim()
		});
		expect(await check()).toBe(false);
		const taken = await get(hub, path);
		expect(taken.value.status).toBe('retired');
		expect((await save(hub, path, taken.tag, { status: 'adopted' })).status).toBe(403);
		await put(tree.root, ink, { ...meta, name: '작업 사본' });
		expect((await get(hub, path)).value.name).toBe('작업 사본');
		expect((await get(hub, api + '/ink')).value).toEqual(meta);
		expect(await repo.head()).toBe(repo.initial);
	});

	it('파일 편집자가 테마만 저장해도 열린 실험에 목록 갱신을 알린다', async () => {
		const { root, start, dir, head, initial } = await fixture();
		const hub = await start();
		await cli(hub, dir, 0, 'try', 'paper');
		const draft = root + '.workspaces/paper';
		expect((await fetch(hub.url + '/w/paper/decks.json')).status, hub.output()).toBe(200);
		await notified(hub, '/w/paper', async () => {
			await put(draft, ink, { ...meta, status: 'retired' });
			await cli(hub, draft, 0, 'save');
		});
		expect((await get(hub, '/api/w/paper/themes/ink')).value.status).toBe('retired');
		expect((await get(hub, api + '/ink')).value).toEqual(meta);
		expect(await head()).toBe(initial);
	});

	it('Git 밖 예제는 읽기만 하고 링크를 거절한다', async () => {
		const { start, dir, root } = await fixture();
		const example = join(dir, 'example');
		await mkdir(example);
		await put(example, 'themes/old/theme.css', '');
		const hub = await start(example);
		const { tag } = await get(hub, api + '/old');
		expect((await (await fetch(hub.url + api)).json()).writable).toBe(false);
		expect((await save(hub, api + '/old', tag, { status: 'retired' })).status).toBe(403);
		// 세대가 없는 읽기 전용 예제에 쓰기 가능한 공간에서 만든 정상 요청을 보낸다.
		const send = await candidateDraft(await start(), 'default');
		expect((await send({}, hub)).status).toBe(403);
		expect(existsSync(join(example, 'themes/wide'))).toBe(false);
		await symlink(join(root, ink), join(example, old));
		const result = await fetch(hub.url + api + '/old');
		expect(result.status).toBe(422);
		expect(await result.text()).not.toContain('PRIVATE_THEME');
	});

	it('잘못된 참고가 있으면 무관한 테마를 읽고 파일별 원인을 보이되 저장은 막는다', async () => {
		const { root, git, head, start } = await fixture();
		const broken = 'library/items/site-broken.json';
		await put(root, broken, '{');
		await git('add', broken);
		await git('commit', '-qm', '일부 손상된 참고');
		const before = await head();
		const hub = await start();
		const view = await fetch(hub.url + api);
		expect(view.status, hub.output()).toBe(200);
		const list = await view.json();
		expect(list.writable).toBe(false);
		expect(list.themes).toContainEqual(meta);
		expect(list.issues).toContainEqual(expect.objectContaining({ file: broken }));
		const path = api + '/ink';
		const { tag } = await get(hub, path);
		const response = await save(hub, path, tag, { status: 'retired' });
		expect(response.status).toBe(422);
		expect((await response.json()).issues).toEqual(list.issues);
		expect((await fetch(hub.url + api + '/absent')).status).toBe(404);
		expect(await head()).toBe(before);
	});

	it('외부 변경은 이전 커밋을 읽고, 확인한 판의 참조가 잘못되면 수락하지 않는다', async () => {
		const { root, start, initial, head } = await fixture();
		const hub = await start();
		const path = api + '/ink';
		const { tag } = await get(hub, path);
		await put(root, ink, { ...meta, status: 'adopted' });
		await put(root, tokens, { sources: [{ item: 'site-missing', took: '잘못된 항목' }], reinterpret: [] });
		expect((await get(hub, path)).value).toEqual(meta);
		expect((await save(hub, path, tag, { status: 'retired' })).status).toBe(409);
		const review = await get(hub, '/api/hub/write-review');
		expect(review.text).not.toContain('PRIVATE_THEME');
		const rejected = await post(hub, 'write-review', { action: 'accept' }, review.tag);
		expect(rejected.status).toBe(422);
		const problem = await rejected.json();
		expect(problem.issues).toContainEqual({ file: tokens, path: '/sources/0/item', rule: 'theme-source' });
		expect(JSON.stringify(problem)).not.toContain('PRIVATE_THEME');
		expect(await head()).toBe(initial);
		await put(root, tokens, { sources: [], reinterpret: [] });
		expect((await post(hub, 'write-review', { action: 'accept' }, review.tag)).status).toBe(412);
		const fresh = await get(hub, '/api/hub/write-review');
		expect((await post(hub, 'write-review', { action: 'accept' }, fresh.tag)).status).toBe(204);
		expect((await get(hub, path)).value.status).toBe('adopted');
		expect(await head()).not.toBe(initial);
	});
});

/** 일회용 허브에서만 실제 ref 교체 전후로 실행 중단이나 외부 변경을 일으킨다. */
function stopAtMove(when: 'before' | 'after' | 'external', branch: string) {
	const module = `
		import child from 'node:child_process';
		import { appendFileSync } from 'node:fs';
		import { join } from 'node:path';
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
					if (!error && '${when}' === 'external') appendFileSync(join(options.cwd, 'library/reasons.json'), '\\n');
					else if (!error) process.exit(79);
					done(error, ...result);
				});
			}
		});
		syncBuiltinESMExports();
	`;
	return ['--import', 'data:text/javascript,' + encodeURIComponent(module)];
}

it.each([
	['before', 'main'], ['after', 'main'], ['after', 'paper']
] as const)('첫 저장이 ref 교체 %s에 끊긴 %s의 파일과 인덱스를 재시작으로 복구한다', async (when, branch) => {
	const repo = await fixture();
	const tree = branch === 'paper' ? await experiment(repo.root) : null;
	const root = tree?.root ?? repo.root;
	const git = gitIn(root);
	const journal = join(tree?.gitDir ?? join(root, '.git'), 'hub-write.json');
	const path = (tree ? '/api/w/paper/themes' : api) + '/old';
	const before = (await git('rev-parse', 'HEAD')).trim();
	const hub = await repo.start(repo.root, stopAtMove(when, branch));
	const current = await get(hub, path);
	await expect(save(hub, path, current.tag, { status: 'retired' })).rejects.toThrow();
	const record = JSON.parse(await readFile(journal, 'utf8'));
	expect(record).toMatchObject({ from: before, paths: [old] });
	expect(existsSync(join(root, old))).toBe(false);
	const restarted = await repo.start();
	const restored = await get(restarted, path);
	expect((await git('rev-parse', 'HEAD')).trim()).toBe(when === 'before' ? before : record.to);
	if (when === 'before') {
		expect(restored).toEqual(current);
		expect(existsSync(join(root, old))).toBe(false);
		expect(await git('ls-files', old)).toBe('');
	} else {
		expect(restored.value.status).toBe('retired');
		expect(await git('show', 'HEAD:' + old)).toBe(restored.text);
		expect(await git('show', ':' + old)).toBe(restored.text);
		expect(await readFile(join(root, old), 'utf8')).toBe(restored.text);
		expect((await git('rev-parse', 'HEAD^')).trim()).toBe(before);
	}
	expect(existsSync(journal)).toBe(false);
	expect(await git('status', '--porcelain')).toBe('');
	if (tree) expect(await repo.head()).toBe(repo.initial);
});

async function candidateDraft(hub: Hub, from = 'ink', prefix = '') {
	const { generation } = await (await fetch(hub.url + prefix + '/themes/specimen/stops')).json();
	const { folderTags } = await (await fetch(hub.url + '/api' + prefix + '/themes')).json();
	const tag = folderTags?.find((row: { id: string }) => row.id === from)?.tag ?? null;
	const draft = {
		id: 'wide', name: '넓은 여백', from, tag, generation, height: 720, number: crypto.randomUUID(),
		input: { '--layout-margin-left': '84', '--font-heading': 'monospace', '--color-accent': '#446688' }
	};
	return (patch: object = {}, server = hub) => fetch(server.url + '/api' + prefix + '/themes', {
		method: 'POST', headers: { origin: server.url, 'content-type': 'application/json', 'if-none-match': '*' },
		body: JSON.stringify({ ...draft, ...patch })
	});
}

describe('테마 초안을 새 후보로 저장', { timeout: 150_000 }, () => {
	it('두 덱이 쓰는 채택 테마의 출처와 지원 언어만 잇고, 응답을 잃어도 한 번만 커밋한다', async () => {
		const repo = await fixture();
		await put(repo.root, ink, { ...meta, status: 'adopted', languages: ['ko'] });
		const book = JSON.parse(await readFile(join(repo.root, 'decks/book/deck.json'), 'utf8'));
		await put(repo.root, 'decks/second/deck.json', { ...book, id: 'second' });
		await repo.git('add', '-A');
		await repo.git('commit', '-qm', '같은 테마를 쓰는 두 덱');
		const before = await repo.head();
		const hub = await repo.start();
		const send = await candidateDraft(hub);
		const first = await send();
		expect(first.status, await first.text() + hub.output()).toBe(201);
		expect((await send()).status).toBe(200);
		expect((await send({ id: 'third' })).status).toBe(409);
		expect((await send({ number: crypto.randomUUID() })).status).toBe(409);
		expect((await repo.git('rev-parse', 'HEAD^')).trim()).toBe(before);
		expect((await repo.git('diff', '--name-only', before, 'HEAD')).trim().split('\n')).toEqual([
			'themes/wide/theme.css', 'themes/wide/theme.json', 'themes/wide/tokens.ts'
		]);
		expect((await get(hub, api + '/wide')).value).toEqual({
			v: 1, id: 'wide', name: '넓은 여백', derivedFrom: 'ink', status: 'candidate', languages: ['ko'],
			set: meta.set, sources: meta.sources, reinterpret: meta.reinterpret
		});
		const css = await repo.git('show', 'HEAD:themes/wide/theme.css');
		expect(css).toContain('[data-theme="wide"]');
		expect(css).toContain('--layout-margin-left: 84px');
		const table = await repo.git('show', 'HEAD:themes/wide/tokens.ts');
		expect(table).toContain("'--font-heading': 'monospace'");
		expect(table).toContain("'--color-accent': '#446688'");
		expect(await repo.git('status', '--porcelain')).toBe('');
	});

	it('허용하지 않은 값과 중복 이름, 바뀐 원본은 파일을 만들기 전에 거절한다', async () => {
		const repo = await fixture();
		const hub = await repo.start();
		const send = await candidateDraft(hub);
		for (const input of [
			{ '--layout-margin-top': '720' }, { '--font-size-base': '7' }, { '--font-heading': 'missing' },
			{ '--color-slide-bg': '#ffffff00' }, { '--color-accent': '#123456; color:red' }, { '--unknown': '1' }
		]) expect((await send({ input })).status).toBe(422);
		expect((await send({ id: 'ink' })).status).toBe(409);
		expect((await send({ name: meta.name })).status).toBe(409);
		expect((await send({ generation: '0'.repeat(16) })).status).toBe(412);
		expect(await repo.head()).toBe(repo.initial);
		const path = api + '/ink';
		expect((await save(hub, path, (await get(hub, path)).tag, { languages: ['en'] })).status).toBe(204);
		const changed = await repo.head();
		expect((await send()).status).toBe(412);
		expect(await repo.head()).toBe(changed);
		expect(existsSync(join(repo.root, 'themes/wide'))).toBe(false);
		expect(await repo.git('status', '--porcelain')).toBe('');
	});

	it('저장할 판의 CSS 범위와 필수값 검사에 걸리면 후보 파일을 하나도 남기지 않는다', async () => {
		const repo = await fixture();
		await put(repo.root, 'themes/old/theme.css', 'body { color: red; }');
		await repo.git('commit', '-qam', '다른 테마의 계약 오류');
		const before = await repo.head();
		const hub = await repo.start();
		const send = await candidateDraft(hub);
		const answer = await send();
		expect(answer.status).toBe(422);
		expect((await answer.json()).message).toContain('「old」');
		expect(await repo.head()).toBe(before);
		expect(existsSync(join(repo.root, 'themes/wide'))).toBe(false);
		expect(await repo.git('status', '--porcelain')).toBe('');
	});

	it('허브 실험에만 기본 테마의 글꼴과 고지를 복사하고 파일 편집자가 인수하면 거절한다', async () => {
		const repo = await fixture();
		await repo.git('rm', '-qr', 'themes', 'decks');
		await repo.git('commit', '-qm', '기본 테마만 있는 공간');
		const before = await repo.head();
		const tree = await experiment(repo.root);
		const hub = await repo.start();
		const send = await candidateDraft(hub, 'default', '/w/paper');
		const result = await send({ id: '2026-wide', input: { '--font-size-base': '30' } });
		expect(result.status, await result.text() + hub.output()).toBe(201);
		const folder = join(tree.root, 'themes/2026-wide');
		for (const name of ['LICENSE.txt', 'Pretendard-Regular.subset.woff2']) {
			expect(await readFile(join(folder, 'fonts', name))).toEqual(await readFile(join(HUB, 'src/themes/default/fonts', name)));
		}
		expect(await readFile(join(folder, 'theme.css'), 'utf8')).toContain('"2026-wide__pretendard"');
		expect(JSON.parse(await readFile(join(folder, 'theme.json'), 'utf8'))).toMatchObject({ derivedFrom: 'default', languages: ['ko', 'en'] });
		expect(await repo.head()).toBe(before);
		await cli(hub, repo.dir, 0, 'try', 'paper');
		expect((await send({ id: 'next', number: crypto.randomUUID() })).status).toBe(403);
		expect(existsSync(join(tree.root, 'themes/next'))).toBe(false);
	});

	it('커밋 직후 다른 파일이 바뀌면 503으로 알리고 외부 변경을 해소한 뒤 같은 요청에 이미 저장한 후보를 돌려준다', async () => {
		const repo = await fixture();
		const hub = await repo.start(repo.root, stopAtMove('external', 'main'));
		const send = await candidateDraft(hub);
		const first = await send();
		const saved = await repo.head();
		expect(saved).not.toBe(repo.initial);
		expect(await repo.git('status', '--porcelain')).toContain(' M library/reasons.json');
		expect(first.status, await first.text()).toBe(503);
		await repo.git('restore', 'library/reasons.json');
		const retried = await send();
		expect(retried.status).toBe(200);
		expect(await retried.json()).toEqual({ id: 'wide' });
		expect(await repo.head()).toBe(saved);
		expect(await repo.git('status', '--porcelain')).toBe('');
	});

	it('반대쪽 여백의 픽셀 계산식을 보존하면서 남는 공간을 검사한다', async () => {
		const repo = await fixture();
		const file = 'themes/ink/theme.css';
		const css = await readFile(join(repo.root, file), 'utf8');
		await put(repo.root, file, css.replace('--layout-margin-right: 16px', '--layout-margin-right: calc(40px * 2)'));
		await repo.git('commit', '-qam', '계산식으로 적은 여백');
		const send = await candidateDraft(await repo.start());
		expect((await send({ input: { '--layout-margin-left': '1185' } })).status).toBe(422);
		const answer = await send({ input: { '--layout-margin-left': '1184' } });
		expect(answer.status, await answer.text()).toBe(201);
		expect(await repo.git('show', 'HEAD:themes/wide/theme.css')).toContain('--layout-margin-right: calc(40px * 2)');
	});

	it('숫자 ID로 바꿀 때 여러 낱말 글꼴을 한 이름으로 묶고 중간 폴더의 고지까지 옮긴다', async () => {
		const repo = await fixture();
		const file = 'themes/ink/theme.css';
		const css = await readFile(join(repo.root, file), 'utf8');
		const fonts = 'fonts/family';
		await put(repo.root, file, css.replace('--font-sans: sans-serif', '--font-sans: ink__Foo Bar, sans-serif')
			+ '@font-face { font-family: ink__Foo Bar; src: url(fonts/family/regular.woff2); }'
			+ '@keyframes ink__spin { to { rotate: 1turn; } } .ph-theme[data-theme="ink"] { --motion: ink__spin 1s linear infinite; animation: var(--motion); }');
		await put(repo.root, 'themes/ink/fonts/OFL.txt', '글꼴 이용 조건');
		await put(repo.root, 'themes/ink/other/NOTICE.txt', '다른 자료의 고지');
		await mkdir(join(repo.root, 'themes/ink', fonts));
		await writeFile(join(repo.root, 'themes/ink', fonts, 'regular.woff2'),
			await readFile(join(HUB, 'src/themes/default/fonts/Pretendard-Regular.subset.woff2')));
		await repo.git('add', '-A');
		await repo.git('commit', '-qm', '여러 낱말 글꼴과 중간 폴더 고지');
		const send = await candidateDraft(await repo.start());
		const answer = await send({ id: '2026-w' });
		expect(answer.status, await answer.text()).toBe(201);
		const saved = await repo.git('show', 'HEAD:themes/2026-w/theme.css');
		expect.soft(saved).toContain('font-family: "2026-w__Foo Bar";');
		expect.soft(saved).toContain('--font-sans: "2026-w__Foo Bar", sans-serif;');
		expect.soft(saved).toContain('@keyframes "2026-w__spin"');
		expect.soft(saved).toContain('--motion: "2026-w__spin" 1s linear infinite;');
		expect.soft(await repo.git('show', 'HEAD:themes/2026-w/tokens.ts')).toContain('"2026-w__Foo Bar", sans-serif');
		expect(existsSync(join(repo.root, 'themes/2026-w/other/NOTICE.txt'))).toBe(false);
		expect(await readFile(join(repo.root, 'themes/2026-w/fonts/OFL.txt'), 'utf8')).toBe('글꼴 이용 조건');
	});

	it.each(['before', 'after'] as const)('커밋 교체 %s에서 연결이 끊겨도 복구와 재시도 뒤 한 벌만 남는다', async (when) => {
		const repo = await fixture();
		const hub = await repo.start(repo.root, stopAtMove(when, 'main'));
		const send = await candidateDraft(hub);
		await expect(send()).rejects.toThrow();
		const restarted = await repo.start();
		await get(restarted, api + '/ink');
		for (const file of ['theme.json', 'theme.css', 'tokens.ts']) {
			expect(existsSync(join(repo.root, 'themes/wide', file))).toBe(when === 'after');
		}
		expect((await send({}, restarted)).status).toBe(when === 'before' ? 201 : 200);
		expect((await repo.git('rev-parse', 'HEAD^')).trim()).toBe(repo.initial);
		expect(await repo.git('status', '--porcelain')).toBe('');
	});
});
