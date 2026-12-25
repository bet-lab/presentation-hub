import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rename, symlink, unlink, writeFile } from 'node:fs/promises';
import { createServer, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { openDeck } from '../../src/apps/decks.server.ts';
import { HUB, tempDir } from '../helpers/build.ts';
import { HUB_COMMAND_VERSION } from '../../src/slices/content-landing/index.server.ts';

const fixture = await tempDir('ph-experiment-cli-');
const live = join(fixture.dir, 'content folder');
const branch = 'charts';
const root = join(live + '.workspaces', branch);
const folder = join(root, 'subfolder');
const decks = join(root, 'decks');
const run = promisify(execFile);
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
const git = async (cwd: string, ...args: string[]) =>
	(await run('git', ['-c', 'user.name=CLI', '-c', 'user.email=test@example.invalid', ...args], {
		cwd, env: { ...env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
	})).stdout.trimEnd();

const calls: { url?: string; method?: string; origin?: string; version?: string | string[]; body: unknown }[] = [];
let origin: string;
let commit: string;
let version: string;
let reply: (response: ServerResponse) => void | Promise<void>;
const json = (res: ServerResponse, body: unknown, status = 200) => {
	res.writeHead(status, { 'content-type': 'application/json' });
	res.end(JSON.stringify(body));
};
const server = createServer(async (req, res) => {
	const chunks: Buffer[] = [];
	for await (const chunk of req) chunks.push(Buffer.from(chunk));
	const raw = Buffer.concat(chunks).toString();
	calls.push({
		url: req.url, method: req.method, origin: req.headers.origin,
		version: req.headers['x-hub-command-version'], body: raw ? JSON.parse(raw) : null
	});
	if (req.url === '/api/hub/command-version') json(res, { version });
	else await reply(res);
});
const ready = () => ({
	state: 'ready', branch, commit, root, owner: 'files', dirty: false, errors: [], active: false, unresolved: [], mediaPending: false, cleanupHeld: []
});
const accept = (body: unknown, status = 200) => {
	reply = (res) => json(res, body, status);
};

beforeAll(async () => {
	await mkdir(live);
	await git(live, 'init', '--initial-branch=main');
	await git(live, 'commit', '--allow-empty', '-m', 'initial');
	await git(live, 'worktree', 'add', '-b', branch, root);
	await mkdir(folder);
	commit = await git(root, 'rev-parse', 'HEAD');
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	const address = server.address();
	if (!address || typeof address === 'string') throw new Error('포트를 확인할 수 없습니다.');
	origin = 'http://127.0.0.1:' + address.port;
});
beforeEach(() => {
	calls.length = 0;
	version = HUB_COMMAND_VERSION;
	accept(ready());
});
afterAll(async () => {
	await new Promise<void>((resolve) => server.close(() => resolve()));
	await fixture.cleanup();
});

async function cli(args: string[], cwd = folder, server = origin) {
	try {
		const result = await run(join(HUB, 'build/hub.js'), args, {
			cwd, env: { ...env, HUB_SERVER: server, GIT_DIR: join(live, '.git'), INIT_CWD: cwd }, timeout: 15_000
		});
		return { ...result, code: 0 };
	} catch (cause) {
		if (!(cause instanceof Error && 'code' in cause && 'stdout' in cause && 'stderr' in cause)) throw cause;
		return { code: cause.code, stdout: String(cause.stdout), stderr: String(cause.stderr) };
	}
}

it('try는 이름만 보내고 실제 작업 사본과 화면 주소를 보인다. status는 로컬 Git 식별값으로 조회한다', async () => {
	const tried = await cli(['try', branch], fixture.dir);
	expect(tried.code).toBe(0);
	expect(tried.stdout).toContain(root);
	expect(tried.stdout).toContain(origin + '/w/charts/');
	expect(calls[0]).toMatchObject({ method: 'GET', url: '/api/hub/command-version' });
	expect(calls[1]).toEqual({
		method: 'POST', url: '/api/hub/experiment', version: HUB_COMMAND_VERSION, origin, body: { action: 'try', name: branch }
	});
	accept({
		...ready(), dirty: true, errors: ['컴파일 실패'], active: true, unresolved: [{ path: 'a b', kind: 'delete' }],
		cleanupHeld: ['분리된 작업 폴더 /another']
	});
	const status = await cli(['status']);
	expect(status.code).toBe(0);
	for (const detail of ['저장하지 않은', '자동 정리를 미뤘습니다. 분리된 작업 폴더 /another', '컴파일 실패', 'a b', 'delete', commit]) expect(status.stdout).toContain(detail);
	accept({ ...ready(), active: true, edited: ['밖 1'], blocked: { message: '스테이징을 푸세요', paths: ['초안 2'] } });
	const blocked = await cli(['status']);
	expect(blocked.code).toBe(0);
	for (const detail of ['밖 1', '멈춤 · 스테이징을 푸세요', '초안 2']) expect(blocked.stdout).toContain(detail);
	expect(blocked.stdout).not.toContain('hub save');
	const repository = createHash('sha256').update(join(live, '.git')).digest('hex');
	expect(calls[3]?.body).toEqual({ action: 'status', branch, checkout: { repository, commit } });
});

it('따라잡기의 충돌과 해결·중단·저장을 구분하고 선택한 쪽과 강제 여부를 그대로 보낸다', async () => {
	const updated = { state: 'updated', commit, active: true, unresolved: [{ path: 'a', kind: 'binary' }] };
	accept(updated);
	const conflict = await cli(['catchup']);
	expect(conflict.code).toBe(1);
	expect(conflict.stdout).toContain('binary');
	accept({ ...updated, unresolved: [] });
	for (const choice of ['ours', 'theirs', 'current']) {
		const args = choice === 'current' ? [] : ['--' + choice, '--force'];
		const resolved = await cli(['resolve', 'a', ...args]);
		expect(resolved.code).toBe(0);
		expect(resolved.stdout).toContain('hub save');
		expect(calls.at(-1)?.body).toMatchObject({ action: 'resolve', choice, path: 'a', force: choice !== 'current' });
	}
	accept({ ...updated, active: false, unresolved: [] });
	expect((await cli(['catchup', '--abort'])).code).toBe(0);
	accept({ ...updated, active: false, unresolved: [], kept: { ref: 'refs/hub/trash/x', commit, paths: ['고친 글'] } });
	const aborted = await cli(['catchup', '--abort']);
	for (const detail of ['고친 글', commit + ':catchup-abort/', 'refs/hub/trash/x']) expect(aborted.stdout).toContain(detail);
	accept({ ...updated, active: false, unresolved: [] });
	await cli(['catchup', '--abort']);
	expect(calls.at(-1)?.body).toMatchObject({ action: 'abort' });
	expect((await cli(['save'])).stdout).toContain(commit);
	expect(calls.at(-1)?.body).toMatchObject({ action: 'save' });
});

it('반영이 앞 모습을 버전으로 남기면 덱마다 알리고 그 작업 사본을 바로 라이브에 맞춘다', async () => {
	const kept = [{ deck: 'book', segments: ['a', 'b'] }, { deck: 'article', segments: ['z'] }];
	const unkept = [{ deck: 'wide', message: '비율이\n바뀌었습니다.' }, { deck: null, message: '견주지 못했습니다.' }];
	const next = 'b'.repeat(40);
	const updated = { state: 'updated', commit: next, active: false, unresolved: [] };
	const replies = (land: object, follow: unknown, status = 200) => {
		reply = (res) => (calls.at(-1)?.url === '/api/hub/land' ? json(res, { state: 'landed', head: next, ...land }) : json(res, follow, status));
	};
	const asked = () => calls.filter(({ method }) => method === 'POST').map(({ url, body }) => [url, body]);
	const checkout = { repository: createHash('sha256').update(join(live, '.git')).digest('hex'), commit };
	const landed = ['/api/hub/land', { branch, checkout }];

	replies({ kept, unkept }, updated);
	const done = await cli(['land']);
	expect(done).toMatchObject({ code: 0, stderr: '' });
	expect(done.stdout.split('\n').slice(0, -1)).toEqual([
		'라이브에 반영했습니다. HEAD ' + next,
		'앞 모습을 버전으로 남긴 슬라이드 · book: a, b', '앞 모습을 버전으로 남긴 슬라이드 · article: z',
		'앞 모습을 버전으로 남기지 못한 덱 · wide: 비율이 바뀌었습니다.', '앞 모습을 버전으로 남기지 못한 덱 · 모두: 견주지 못했습니다.',
		'작업 사본도 라이브에 맞췄습니다. HEAD ' + next
	]);
	expect(asked()).toEqual([landed, ['/api/hub/experiment', { action: 'catchup', branch, checkout }]]);

	// 맞추는 일이 막히거나 부딪혀도 이미 끝난 반영은 성공이다
	replies({ kept }, { state: 'rejected', code: 'experiment', message: '맡은 실험이 아닙니다.' }, 409);
	expect(await cli(['land'])).toMatchObject({ code: 0, stderr: expect.stringMatching(/반영은 마쳤지만.*맡은 실험이 아닙니다.*라이브를 받으세요/s) });
	replies({ kept }, { ...updated, active: true, unresolved: [{ path: 'decks/book/deck.json', kind: 'text' }] });
	const crossed = await cli(['land']);
	expect(crossed).toMatchObject({ code: 0, stdout: expect.stringContaining('미해결 1건') });
	expect(crossed.stdout).not.toContain('맞췄습니다');

	// 남긴 것이 없으면 작업 사본을 건드리지 않고, 다른 폴더에서 이름으로 반영하면 할 일만 알린다
	calls.length = 0;
	replies({ unkept }, updated);
	expect((await cli(['land'])).code).toBe(0);
	expect(asked()).toEqual([landed]);
	replies({ kept }, updated);
	expect(await cli(['land', branch], live)).toMatchObject({ code: 0, stdout: expect.stringContaining('먼저 그 작업 사본에 라이브를 받으세요') });
	expect(asked()).toEqual([landed, ['/api/hub/land', { branch }]]);
});

it('앞선 반영의 응답을 잃고 다시 불러도 작업 사본이 라이브보다 뒤면 맞춘다', async () => {
	await git(live, 'commit', '--allow-empty', '-m', '앞 모습을 담은 반영');
	const ahead = await git(live, 'rev-parse', 'HEAD');
	const updated = { state: 'updated', commit: ahead, active: false, unresolved: [] };
	const replies = (answer: object) => {
		reply = (res) => json(res, calls.at(-1)?.url === '/api/hub/land' ? answer : updated);
	};
	const asked = () => calls.splice(0).filter(({ method }) => method === 'POST').map(({ url }) => url);
	const both = ['/api/hub/land', '/api/hub/experiment'];

	replies({ state: 'unchanged', head: ahead });
	expect(await cli(['land'])).toEqual({
		code: 0, stderr: '', stdout: `라이브에 이미 포함되어 있습니다. HEAD ${ahead}\n작업 사본도 라이브에 맞췄습니다. HEAD ${ahead}\n`
	});
	expect(asked()).toEqual(both);
	expect(await cli(['land', branch], live)).toMatchObject({ code: 0, stdout: expect.stringContaining('먼저 그 작업 사본에 라이브를 받으세요') });
	expect(asked()).toEqual(['/api/hub/land']);
	// 더했지만 그릴 수 없는 버전만 있을 때도 덱은 한 판 뒤처진다
	replies({ state: 'landed', head: ahead, unkept: [{ deck: 'book', message: '앞 모습을 버전으로 더했지만 지금은 그릴 수 없습니다: 까닭' }] });
	expect((await cli(['land'])).code).toBe(0);
	expect(asked()).toEqual(both);

	// 라이브를 이미 품었거나 이 저장소에 없는 커밋이면 건드리지 않는다
	for (const head of [commit, 'b'.repeat(40)]) {
		replies({ state: 'unchanged', head });
		expect((await cli(['land'])).stdout).toBe(`라이브에 이미 포함되어 있습니다. HEAD ${head}\n`);
		expect(asked()).toEqual(['/api/hub/land']);
	}
});

it('조회는 메타와 테마 오류를 JSON에 싣고 검사와 촬영은 저장 후 고정한 커밋을 보인다', async () => {
	const scene = {
		id: 'title--dark', name: '제목', version: 1, kind: 'slide', anchors: [], variantOf: 'title',
		fields: { constructor: { kind: 'list', description: null, item: { kind: 'text', label: '줄', description: null } } },
		beats: [0.5, 1], beatDur: 600, continuable: false
	};
	// 커밋에 묶은 장면은 그것을 적은 덱만 쓴다. 고를 목록에는 없다
	accept({ state: 'scenes', commit, scenes: [scene, { ...scene, id: `${scene.id}@${'c'.repeat(40)}` }], failedPins: [], samePins: [] });
	expect(JSON.parse((await cli(['scenes'])).stdout)).toEqual({ commit, scenes: [{ ...scene, beatCount: 2 }] });
	const error = { theme: 'broken', rule: 'theme-var', message: '색 이름 확인' };
	accept({ state: 'themes', commit, themes: ['default'], themeErrors: [error] });
	expect(JSON.parse((await cli(['themes'])).stdout)).toEqual({ commit, themes: [
		{ id: 'default', status: 'ready', errors: [] }, { id: 'broken', status: 'error', errors: [error] }
	] });
	const saved = 'b'.repeat(40);
	accept({ state: 'checked', commit: saved, errors: ['검사 오류'] });
	const checked = await cli(['check']);
	expect(checked.code).toBe(1);
	expect(checked.stdout).toContain(saved);
	expect(checked.stderr).toContain('검사 오류');
	const file = join(fixture.dir, 'captured.png');
	accept({ state: 'shot', commit: saved, file });
	for (const stop of [0, 2]) {
		const shot = await cli(['shot', 'demo', ...(stop ? ['2'] : [])]);
		expect(shot.code).toBe(0);
		expect(shot.stdout).toContain(saved);
		expect(shot.stdout).toContain(file);
		expect(calls.at(-1)?.body).toMatchObject({ action: 'shot', deck: 'demo', stop });
	}
});

it('다른 기기, 잘못된 명령·옵션·경로 및 주 작업 사본에서는 요청하지 않는다', async () => {
	expect((await cli(['try', branch], live, 'https://other.test.ts.net')).code).toBe(1);
	expect((await cli(['deck', 'new', 'no'], live)).code).toBe(1);
	for (const args of [
		['try', 'main'], ['save', '--force'], ['resolve', 'a', '--ours', '--theirs'], ['resolve', '../x'],
		['check', '--abort'], ['abort'], ['deck', 'new', '../x'], ['shot', 'demo', '1e2'], ['shot', 'demo', '1.5'],
		['shot', 'demo', '9007199254740992'], ['themes', 'extra'], ['catchup', '--abort', '--abort']
	]) expect((await cli(args)).code, args.join(' ')).toBe(1);
	expect(calls).toEqual([]);
});

it('판 불일치·오류·끊긴 응답에서는 재요청하지 않는다', async () => {
	version = '1';
	expect((await cli(['save'])).stderr).toContain('판이 다릅니다');
	expect(calls).toHaveLength(1);
	version = HUB_COMMAND_VERSION;
	accept({ state: 'rejected', code: 'bad', message: '검사 거절', commit }, 422);
	const rejected = await cli(['check']);
	expect(rejected.stderr).toContain(commit);
	expect(rejected.stderr).toContain('검사 거절');
	accept({ state: 'checked', commit, errors: [] });
	expect((await cli(['save'])).code).toBe(1);
	reply = (res) => { res.destroy(); };
	expect((await cli(['catchup'])).stderr).toContain('hub status');
	expect(calls.filter((call) => call.method === 'POST')).toHaveLength(3);
});

it('빈 덱을 오직 확인한 사본에 하나만 만들고 같은 id로 동시에 실행해도 덮어쓰지 않는다', async () => {
	const path = join(decks, 'blank', 'deck.json');
	const results = await Promise.all([cli(['deck', 'new', 'blank']), cli(['deck', 'new', 'blank'])]);
	expect(results.map((r) => r.code).sort()).toEqual([0, 1]);
	expect(results.find((r) => !r.code)?.stdout).toContain(path);
	const before = await readFile(path, 'utf8');
	expect((await cli(['deck', 'new', 'blank'])).code).toBe(1);
	expect(await readFile(path, 'utf8')).toEqual(before);
	expect(await openDeck({ contentRoot: root, id: 'blank', scenes: { scenes: [] } })).toMatchObject({
		ok: true, deck: { id: 'blank', segments: [], theme: 'default' }
	});
	expect(await git(root, 'rev-parse', 'HEAD')).toBe(commit);
	expect(calls.filter((c) => c.method === 'POST').every((c) => JSON.stringify(c.body).includes('"action":"status"'))).toBe(true);
});

it('다른 사본·쓰기 주체·충돌 상태와 요청 중 바뀐 폴더·링크·HEAD를 거절한다', async () => {
	await mkdir(decks, { recursive: true });
	const args = ['deck', 'new', 'unsafe'];
	for (const other of [{ owner: 'hub' }, { active: true }, { mediaPending: true }, { mediaPending: undefined }, { branch: 'other' }, { commit: 'b'.repeat(40) }, { root: live }]) {
		accept({ ...ready(), ...other });
		expect((await cli(args)).code).toBe(1);
	}
	const outside = join(fixture.dir, 'outside');
	await mkdir(outside);
	reply = async (res) => {
		await rename(decks, decks + '-old');
		await symlink(outside, decks);
		json(res, ready());
	};
	expect((await cli(args)).code).toBe(1);
	expect((await cli(args)).code).toBe(1);
	expect(await readdir(outside)).toEqual([]);
	await rename(decks, decks + '-link');
	await rename(decks + '-old', decks);
	const prior = await readdir(decks);
	reply = async (res) => {
		await git(root, 'commit', '--allow-empty', '-m', 'concurrent commit');
		json(res, ready());
	};
	expect((await cli(args)).code).toBe(1);
	expect(await readdir(decks)).toEqual(prior);
	// 상태를 확인한 뒤 다른 명령이 매체 추가를 시작했다. 응답이 정상이어도 파일을 놓지 않는다.
	const journal = join(await git(root, 'rev-parse', '--absolute-git-dir'), 'hub-media-add.json');
	commit = await git(root, 'rev-parse', 'HEAD');
	reply = async (res) => {
		await writeFile(journal, '{}');
		json(res, ready());
	};
	const pending = await cli(args);
	expect(pending.code).toBe(1);
	expect(pending.stderr).toContain('hub media add');
	expect(await readdir(decks)).toEqual(prior);
	await unlink(journal);
	commit = await git(root, 'rev-parse', 'HEAD');
});

it('PDF 출력 파일 이름으로 옵션을 소비하지 않고 ./로 시작하는 파일은 인자로 읽는다', async () => {
	for (const args of [['--out', '--engine'], ['--out=-x'], ['--out', '--', 'out.pdf']]) {
		const result = await cli(['pdf', 'demo', ...args]);
		expect(result.code).toBe(2);
		expect(result.stderr).toContain('쓰는 법');
	}
	const result = await cli(['pdf', 'demo', '--out', './-x', '--content', '없는폴더']);
	expect(result.stderr).toContain('내용 폴더가 없다');
	expect(calls).toEqual([]);
});
