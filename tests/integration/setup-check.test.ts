import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { chmod, cp, mkdir, readdir, readFile, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { delimiter, dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { HUB, tempDir } from '../helpers/build.ts';

// 설치 점검(scripts/setup/check.mjs)을 꾸민 기기에서 돌려 본다. 스크립트가 제 자리에서 허브를 찾으므로, 임시 폴더에 허브의
// 뼈대를 만들고 스크립트를 그리로 복사한다. Git 은 진짜를 쓰고 이 시험의 설정만 읽게 한다. 진짜 Chrome 은 띄우지 않는다.

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
	for (const cleanup of cleanups.splice(0).toReversed()) await cleanup();
});

const which = (name: string): string =>
	(process.env.PATH ?? '').split(delimiter).map((dir) => join(dir, name))
		.find((path) => spawnSync(path, ['--version']).status === 0) ?? name;

/** 모두 갖춘 기기 하나. hub 는 허브의 뼈대, bin 은 PATH 전체다 */
async function machine() {
	const tmp = await tempDir('ph-setup-');
	cleanups.push(tmp.cleanup);
	const [hub, bin, home] = ['hub', 'bin', 'home'].map((name) => join(tmp.dir, name));
	const files = {
		[join(hub, 'package.json')]: JSON.stringify({ engines: { node: '>=22.17' } }),
		[join(hub, '.node-version')]: process.versions.node + '\n',
		[join(hub, 'pnpm-lock.yaml')]: 'lock: 1\n',
		[join(hub, 'node_modules/.pnpm/lock.yaml')]: 'lock: 1\n',
		[join(hub, 'node_modules/playwright/index.js')]:
			"exports.chromium = { launch: async ({ channel }) => ({ version: () => channel + ' 1.2', close: async () => {} }) };",
		[join(hub, 'build/index.js')]: '',
		[join(hub, 'build/hub.js')]: '',
		[join(bin, 'pnpm')]: '#!/bin/sh\necho 11.17.0\n',
		[join(bin, 'ffmpeg')]: '#!/bin/sh\necho ffmpeg version 8\n',
		[join(bin, 'ffprobe')]: '#!/bin/sh\necho ffprobe version 8\n',
		[join(home, '.gitconfig')]: '[user]\n\tname = Student\n\temail = student@example.test\n'
	};
	for (const [path, text] of Object.entries(files)) {
		await mkdir(dirname(path), { recursive: true });
		await writeFile(path, text);
	}
	await Promise.all(['pnpm', 'ffmpeg', 'ffprobe'].map((name) => chmod(join(bin, name), 0o755)));
	await symlink(which('git'), join(bin, 'git'));
	await cp(join(HUB, 'scripts/setup'), join(hub, 'scripts/setup'), { recursive: true });
	return { hub, bin, home };
}

/**
 * 저장할 수 있는지 묻는 주소에 body 를 답하는 서버. body 가 없으면 답하지 않는다. sync 는 동기화를 묻는 주소의 답이다. 허브의 응답 꼴은
 * write-review 와 sync-status 의 시험이 본다
 */
async function answering(body: string | null, status = 200, sync?: object): Promise<string> {
	const server = createServer((request, response) => {
		if (sync && request.url === '/api/hub/sync') return response.end(JSON.stringify(sync));
		response.statusCode = request.url === '/api/hub/write-review' ? status : 404;
		if (body !== null) response.end(body);
	}).listen(0, '127.0.0.1');
	await once(server, 'listening');
	cleanups.push(() => {
		server.closeAllConnections();
		return new Promise((done) => server.close(done));
	});
	const at = server.address();
	return 'http://127.0.0.1:' + (typeof at === 'object' && at ? at.port : 0);
}
const review = (state: string, message = '') => JSON.stringify({ state, message, changes: [] });

/** 이 시험을 돌리는 기기의 환경을 물려주지 않고 점검한다. 답하는 서버가 이 프로세스에 있으므로 기다리는 동안 막지 않는다 */
const checkWith = ({ hub, bin, home }: Awaited<ReturnType<typeof machine>>, ...args: string[]) =>
	new Promise<{ code: number | string | null | undefined; output: string }>((done) => {
		execFile(process.execPath, [join(hub, 'scripts/setup/check.mjs'), ...args], {
			cwd: hub, env: { PATH: bin, HOME: home, XDG_CONFIG_HOME: home, GIT_CONFIG_NOSYSTEM: '1' }
		}, (error, stdout, stderr) => done({ code: error ? error.code : 0, output: stdout + stderr }));
	});
/** 방금 닫아 아무도 듣지 않는 주소. fetch 는 9번 같은 잘 알려진 포트를 연결하기 전에 거절하므로 쓰지 않는다 */
async function closed(): Promise<string> {
	const at = await answering('');
	await cleanups.pop()?.();
	return at;
}
/** 서버를 주지 않으면 허브가 떠 있지 않은 기기다 */
const check = async (pc: Awaited<ReturnType<typeof machine>>, server?: string) => checkWith(pc, '--server', server ?? await closed());

/** 폴더의 모든 파일의 자리와 내용. 링크가 가리키는 기기의 Git 은 읽지 않는다 */
async function contents(root: string): Promise<[string, string][]> {
	const entries = await readdir(root, { recursive: true, withFileTypes: true });
	const files = entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name)).toSorted();
	return Promise.all(files.map(async (path): Promise<[string, string]> => [path, await readFile(path, 'utf8')]));
}

describe('설치 점검', () => {
	it('모두 갖추고 저장할 수 있는 허브가 떠 있으면 0 으로 끝나고 아무것도 쓰지 않는다', async () => {
		const pc = await machine();
		const before = await contents(dirname(pc.hub));
		const { code, output } = await check(pc, await answering(review('clean')));
		expect(code, output).toBe(0);
		expect(output).toContain('Google Chrome chrome 1.2');
		expect(output).toContain('떠 있는 허브에 저장할 수 있습니다.');
		expect(output).not.toMatch(/필요 |선택 /);
		expect(await contents(dirname(pc.hub))).toEqual(before);
	});

	it.each<[string, (pc: Awaited<ReturnType<typeof machine>>) => Promise<unknown>, string]>([
		['Git 이 없다', ({ bin }) => rm(join(bin, 'git')), 'Git이 없습니다.'],
		['Git 의 판이 낮다', async ({ bin }) => {
			await rm(join(bin, 'git'));
			await writeFile(join(bin, 'git'), '#!/bin/sh\necho git version 2.34.1\n', { mode: 0o755 });
		}, 'Git 2.34.1은 판이 낮아 저장할 수 없습니다.'],
		['Git 에 이름이 없다', ({ home }) => writeFile(join(home, '.gitconfig'), '[user]\n\temail = student@example.test\n'), 'user.name'],
		['pnpm 이 없다', ({ bin }) => rm(join(bin, 'pnpm')), 'pnpm이 없습니다.'],
		['Node 의 판이 낮다', ({ hub }) => writeFile(join(hub, 'package.json'), JSON.stringify({ engines: { node: '>=99.1' } })), '판이 낮습니다.'],
		['의존성이 없다', ({ hub }) => rm(join(hub, 'node_modules'), { recursive: true }), 'pnpm install'],
		['허브를 새로 받고 설치하지 않았다', ({ hub }) => writeFile(join(hub, 'pnpm-lock.yaml'), 'lock: 2\n'), '다시 설치하지 않았습니다.'],
		['Chrome 이 없다', ({ hub }) => writeFile(join(hub, 'node_modules/playwright/index.js'),
			"exports.chromium = { launch: async () => { throw new Error('distribution not found\\nmore'); } };"), 'playwright install chrome\n'],
		['Chrome 이 있는데 뜨지 않는다', ({ hub }) => writeFile(join(hub, 'node_modules/playwright/index.js'),
			"exports.chromium = { launch: async () => { throw new Error('closed\\nmore'); } };"), '띄우지 못했습니다. closed\n'],
		['빌드하지 않았다', ({ hub }) => rm(join(hub, 'build'), { recursive: true }), 'pnpm build']
	])('%s: 할 일을 알리고 1 로 끝난다', async (_, damage, text) => {
		const pc = await machine();
		await damage(pc);
		const { code, output } = await check(pc);
		expect(code, output).toBe(1);
		expect(output).toContain(text);
		expect(output).toContain('‘필요’가 1개 있습니다.');
	});

	it.each([
		['읽기 전용이면 허브가 답한 까닭을 옮긴다', review('disabled', '라이브가 main 브랜치를 쓰지 않습니다.'), '라이브가 main 브랜치를 쓰지 않습니다.'],
		['허브 밖에서 고친 파일이 있으면 검토할 자리를 알린다', review('changed', '변경된 파일 전체를 확인해 주세요.'), '‘변경 검토’'],
		['그 밖의 까닭으로 멈췄으면 까닭과 볼 것을 알린다', review('blocked', '검토 범위 밖의 파일이 있습니다.'), '검토 범위 밖의 파일이 있습니다.'],
		['글을 답하는 다른 프로그램', '<!doctype html>', '허브가 아닌 프로그램'],
		['JSON 을 답하는 다른 프로그램', '{"message":"Not Found"}', '허브가 아닌 프로그램'],
		['빈 JSON 을 답하는 다른 프로그램', 'null', '허브가 아닌 프로그램'],
		['오류를 답하는 다른 프로그램', review('clean'), '허브가 아닌 프로그램', 500],
		['제때 답하지 않으면 없다고 하지 않는다', null, '10초 안에 답이 없어']
	])('떠 있는 허브: %s', { timeout: 30_000 }, async (_, body, text, status = 200) => {
		const { code, output } = await check(await machine(), await answering(body, status));
		expect(code, output).toBe(1);
		expect(output).toContain(text);
	});

	it('없어도 되는 것만 빠졌으면 알리기만 하고 0 으로 끝난다', async () => {
		const pc = await machine();
		await rm(join(pc.bin, 'ffprobe'));
		await writeFile(join(pc.hub, '.node-version'), '99.0.0\n');
		const example = JSON.stringify({ state: 'disabled', message: '예제에서는 덱을 바꿀 수 없습니다.', changes: [], example: true });
		const { code, output } = await check(pc, await answering(example));
		expect(code, output).toBe(0);
		expect(output.match(/^ {2}선택 /gm)).toHaveLength(3);
		expect(output).toContain('pnpm runtime set node 99.0.0 -g');
	});

	it('허브가 떠 있지 않으면 띄우는 명령을 알린다', async () => {
		const { code, output } = await check(await machine());
		expect(code, output).toBe(0);
		expect(output).toContain('PRESENTATION_CONTENT=<내용 폴더>');
		expect(output).toContain('HUB_SYNC_REMOTE=origin');
	});

	it('받은 커밋보다 먼저 만든 빌드는 다시 빌드하라고 권한다', async () => {
		const pc = await machine();
		const git = (...args: string[]) => execFileSync('git', ['-C', pc.hub, '-c', 'user.name=T', '-c', 'user.email=t@example.test', ...args], {
			env: { PATH: process.env.PATH, HOME: pc.home, GIT_CONFIG_NOSYSTEM: '1' }
		});
		git('init', '-q');
		git('commit', '-q', '--allow-empty', '-m', 'new');
		const committed = Number(git('log', '-1', '--format=%ct'));
		await utimes(join(pc.hub, 'build/hub.js'), committed, committed);
		expect((await check(pc)).output, '같은 때의 빌드').not.toContain('빌드가 받은 코드보다 오래됐습니다.');
		await utimes(join(pc.hub, 'build/hub.js'), committed - 1, committed - 1);
		const { code, output } = await check(pc);
		expect(code, output).toBe(0);
		expect(output).toContain('빌드가 받은 코드보다 오래됐습니다.');
	});

	it.each([
		['인자의 꼴', 'http://127.0.0.1:3000'], ['http 가 빠진 주소', '--server', 'localhost:3000'],
		['폴더가 없는 --offline', '--offline'], ['두 번 준 이름', '--offline', 'a', '--offline', 'b']
	])('모르는 %s에는 쓰는 법을 내고 2 로 끝난다', async (_, ...args) => {
		const { code, output } = await checkWith(await machine(), ...args);
		expect(code).toBe(2);
		expect(output).toContain('사용법');
	});
});

describe('인터넷 없이 일하기 전후의 점검', () => {
	/** 원격과 같은 커밋에 있는 내용 폴더와, 커밋을 하나씩 더하는 손 */
	async function traveller() {
		const pc = await machine();
		const run = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, '-c', 'maintenance.auto=false', ...args], {
			env: { PATH: process.env.PATH, HOME: pc.home, GIT_CONFIG_NOSYSTEM: '1' }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']
		});
		const [content, remote] = ['content', 'remote.git'].map((name) => join(dirname(pc.hub), name));
		const commit = (cwd: string) => run(cwd, 'commit', '-q', '--allow-empty', '-m', 'work');
		/** 폴더를 원격이 있는 저장소로 만들고 지금까지의 것을 모두 올린다 */
		const publish = (cwd: string, at: string) => {
			run(dirname(pc.hub), 'init', '-q', '--bare', at);
			run(at, 'config', 'maintenance.auto', 'false');
			run(cwd, 'init', '-q', '-b', 'main');
			run(cwd, 'add', '-A');
			commit(cwd);
			run(cwd, 'remote', 'add', 'origin', at);
			run(cwd, 'push', '-q', 'origin', 'main');
		};
		await mkdir(content);
		publish(content, remote);
		return { pc, content, run, commit, publish };
	}
	const synced = (minutes = 1, report: object = { state: 'synced', retry: 'none' }, running = false) =>
		({ sync: { report, running, lastSyncedAt: new Date(Date.now() - minutes * 60_000).toISOString() }, writeBlocked: false });
	/** 허브가 동기화를 마친 때를 그 내용 폴더에도 적어 둔 것. 폴더의 식별 번호는 허브의 checkout.server.ts 가 읽는 꼴이다 */
	const served = async (content: string, at: string, gitDir = join(content, '.git'), commonDir = gitDir) => {
		const folders = await Promise.all([content, gitDir, commonDir].map((path) => stat(path, { bigint: true })));
		const identity = folders.map(({ dev, ino }) => dev + ':' + ino).join('/');
		await writeFile(join(gitDir, 'hub-sync-' + 'a'.repeat(64) + '.json'), JSON.stringify({ version: 1, identity, report: null, lastSyncedAt: at }));
	};
	const away = async (
		pc: Awaited<ReturnType<typeof machine>>, content: string,
		answer: { sync?: { lastSyncedAt: string | null; report: object | null; running: boolean } | null; writeBlocked?: boolean } = synced()
	) => {
		if (answer.sync?.lastSyncedAt) await served(content, answer.sync.lastSyncedAt);
		return checkWith(pc, '--server', await answering(review('clean'), 200, answer), '--offline', content);
	};

	it('원격과 맞았고 이 컴퓨터에만 있는 것이 없으면 0 으로 끝나고 아무것도 쓰지 않는다', async () => {
		const { pc, content, publish } = await traveller();
		publish(pc.hub, join(dirname(pc.hub), 'hub.git'));
		// 내용은 그대로이고 고친 때만 달라진 파일이 있으면 git status 는 인덱스를 고쳐 쓴다
		await utimes(join(pc.hub, 'package.json'), 1, 1);
		const sync = synced();
		await served(content, sync.sync.lastSyncedAt);
		const before = await contents(dirname(pc.hub));
		const { code, output } = await away(pc, content, sync);
		expect(code, output).toBe(0);
		expect(output).toContain('동기화를 마쳤습니다.');
		expect(output).toContain('이 컴퓨터에만 있는 작업이 없습니다.');
		expect(await contents(dirname(pc.hub))).toEqual(before);
	});

	it.each<[string, () => Parameters<typeof away>[2], number, string]>([
		['동기화하지 않는 허브', () => ({ sync: null }), 0, '저장한 것은 이 컴퓨터에만 남습니다.'],
		['동기화를 묻지 못하는 허브', () => ({}), 1, '허브에 묻지 못했습니다.'],
		['도는 회차', () => synced(1, { state: 'synced', retry: 'none' }, true), 1, '아직 돌고 있습니다.'],
		['끊긴 연결', () => synced(1, { state: 'stopped', retry: 'next' }), 1, '동기화를 마치지 못했습니다.'],
		['첫 회차 전', () => ({ sync: { report: null, running: false, lastSyncedAt: null } }), 1, '동기화를 마치지 못했습니다.'],
		['충돌', () => synced(1, { state: 'stopped', retry: 'land' }), 1, '‘동기화 멈춤’을 눌러 풉니다.'],
		['오래된 동기화', () => synced(90), 1, '마지막 동기화가 90분 전입니다.']
	])('%s: 떠나기 전에 할 일을 알린다', async (_, sync, expected, message) => {
		const { pc, content } = await traveller();
		const { code, output } = await away(pc, content, sync());
		expect(code, output).toBe(expected);
		expect(output).toContain(message);
	});

	it('올리지 않은 저장과 실험, 허브 코드를 모두 부르고, 원격에 있는 것은 부르지 않는다', async () => {
		const { pc, content, run, commit, publish } = await traveller();
		publish(pc.hub, join(dirname(pc.hub), 'hub.git'));
		run(content, 'branch', 'untouched');
		commit(content);
		commit(content);
		run(content, 'push', '-q', 'origin', 'main~1:refs/heads/shared');
		for (const name of ['one', 'two']) {
			run(content, 'switch', '-q', '-c', name);
			commit(content);
		}
		run(pc.hub, 'switch', '-q', '-c', 'fix/plane');
		commit(pc.hub);
		await writeFile(join(pc.hub, 'draft.txt'), '커밋하지 않은 글');
		const { code, output } = await away(pc, content);
		expect(code, output).toBe(0);
		expect(output).toContain('라이브에 아직 올리지 않은 저장이 1개 있습니다.');
		expect(output).toMatch(/이 컴퓨터에만 있는 실험이 2개 있습니다\. (one, two|two, one)\n/);
		expect(output).toContain('원격에 없는 허브 코드가 브랜치 1개에 있습니다. fix/plane\n');
		expect(output).toContain('커밋하지 않은 허브 코드가 폴더 1개에 있습니다.');
		expect(output).not.toContain('untouched');
		expect(output).toContain('허브가 스스로 올립니다.');

		// 같은 것을 동기화하지 않는 허브로 보면, 저절로 올라간다고도 공유하라고도 하지 않는다
		const alone = await away(pc, content, { sync: null });
		expect(alone.code, alone.output).toBe(0);
		expect(alone.output).toContain('저장한 것은 이 컴퓨터에만 남습니다.');
		expect(alone.output).toContain('라이브에 아직 올리지 않은 저장이 1개 있습니다.\n');
		expect(alone.output).toContain('이 컴퓨터에만 있는 실험이 2개 있습니다.');
		expect(alone.output).not.toMatch(/스스로 올립니다|hub share/);

		// 충돌로 사람을 기다리는 허브는 스스로 올리지 않는다
		expect((await away(pc, content, synced(1, { state: 'stopped', retry: 'land' }))).output).not.toContain('스스로 올립니다');
		// 저장을 멈춘 허브도 마찬가지다
		expect((await away(pc, content, { ...synced(), writeBlocked: true })).output).toContain('라이브에 아직 올리지 않은 저장이 1개 있습니다.\n');
	});

	it('이름이 같은 태그가 있어도 실험을 빠뜨리지 않고, 저장하지 않은 편집이 있는 실험 폴더를 부른다', async () => {
		const { pc, content, run, commit } = await traveller();
		const trial = (name: string) => join(dirname(content), 'content.workspaces', name);
		for (const name of ['tagged', 'draft', 'gone']) run(content, 'worktree', 'add', '-q', '-b', name, trial(name));
		commit(trial('tagged'));
		run(content, 'tag', 'tagged', 'main');
		await writeFile(join(trial('draft'), 'note.txt'), '자동 저장 전의 편집');
		run(content, 'config', 'status.showUntrackedFiles', 'no');
		await rm(trial('gone'), { recursive: true });
		const { code, output } = await away(pc, content);
		expect(code, output).toBe(0);
		expect(output).toContain('이 컴퓨터에만 있는 실험이 1개 있습니다. tagged\n');
		expect(output).toMatch(/아직 저장하지 않은 편집이 실험 폴더 1개에 있습니다\..*\n +\S*content\.workspaces\/draft\n +hub save\n/);
	});

	it('브랜치 없이 꺼내 둔 폴더의 커밋과 치워 둔 허브 코드를 부르고, 원격에 있는 커밋을 꺼내 둔 폴더는 부르지 않는다', async () => {
		const { pc, content, run, commit, publish } = await traveller();
		publish(pc.hub, join(dirname(pc.hub), 'hub.git'));
		for (const [root, name] of [[pc.hub, 'code'], [content, 'deck']]) {
			for (const kind of ['same', 'ahead']) run(root, 'worktree', 'add', '-q', '--detach', join(dirname(pc.hub), name + '-' + kind));
			commit(join(dirname(pc.hub), name + '-ahead'));
		}
		await writeFile(join(pc.hub, 'package.json'), JSON.stringify({ engines: { node: '>=22.18' } }));
		run(pc.hub, 'stash', 'push', '-q');
		const { code, output } = await away(pc, content);
		expect(code, output).toBe(0);
		expect(output.match(/브랜치에 없는 커밋이 작업 폴더 1개에 있습니다\./g)).toHaveLength(2);
		for (const name of ['code', 'deck']) expect(output).toContain(join(dirname(pc.hub), name + '-ahead'));
		expect(output).not.toContain('-same');
		expect(output).toContain('치워 둔 허브 코드(stash)가 있습니다.');
	});

	it('덜 받은 저장소에서도 빠진 객체를 받아 오지 않고 남은 작업을 알린다', async () => {
		const { pc, content, run } = await traveller();
		const [remote, partial] = ['remote.git', 'partial'].map((name) => join(dirname(content), name));
		const lines = Array.from({ length: 200 }, (_, at) => at + '\n').join('');
		await writeFile(join(content, 'old.txt'), lines);
		run(content, 'add', '-A');
		run(content, 'commit', '-q', '-m', 'work');
		run(content, 'push', '-q', 'origin', 'main');
		run(remote, 'config', 'uploadpack.allowFilter', 'true');
		run(dirname(content), 'clone', '-q', '-b', 'main', '--no-checkout', '--filter=blob:none', 'file://' + remote, partial);
		// 받지 않은 파일과 거의 같은 새 파일이다. 이름이 바뀐 것인지 견주려면 받지 않은 쪽을 읽어야 한다
		await writeFile(join(partial, 'new.txt'), lines + '한 줄 더\n');
		run(partial, 'add', 'new.txt');
		const sync = synced();
		await served(partial, sync.sync.lastSyncedAt);
		const before = await contents(partial);
		const { code, output } = await away(pc, partial, sync);
		expect(code, output).toBe(0);
		expect(output).toContain('이 컴퓨터에만 있는 작업이 없습니다.');
		expect(await contents(partial)).toEqual(before);
	});

	it.each(['for-each-ref', 'rev-list', 'worktree', 'status'])('git %s 가 답하지 않으면 남은 작업이 없다고 하지 않는다', async (command) => {
		const { pc, content } = await traveller();
		await rm(join(pc.bin, 'git'));
		await writeFile(join(pc.bin, 'git'), `#!/bin/sh\ncase " $* " in *' ${command} '*) exit 128;; esac\nexec '${which('git')}' "$@"\n`, { mode: 0o755 });
		const { code, output } = await away(pc, content);
		expect(code, output).toBe(1);
		expect(output).toContain('이 컴퓨터에만 있는 작업이 있는지 확인하지 못했습니다.');
		expect(output).not.toContain('작업이 없습니다.');
	});

	it('허브 폴더의 Git 을 읽지 못하면 허브 코드에 남은 작업이 없다고 하지 않는다', async () => {
		const { pc, content, publish } = await traveller();
		publish(pc.hub, join(dirname(pc.hub), 'hub.git'));
		await writeFile(join(pc.hub, '.git/config'), '[broken');
		const { code, output } = await away(pc, content);
		expect(code, output).toBe(1);
		expect(output).toContain('이 컴퓨터에만 있는 작업이 있는지 확인하지 못했습니다.');
		expect(output).not.toContain('작업이 없습니다.');
	});

	it('연결된 작업 폴더를 라이브로 보는 허브의 기록은 그 폴더의 것으로만 읽는다', async () => {
		const { pc, content, run } = await traveller();
		const linked = join(dirname(content), 'linked');
		run(content, 'switch', '-q', '-c', 'elsewhere');
		run(content, 'worktree', 'add', '-q', linked, 'main');
		const sync = synced();
		const look = async () => checkWith(pc, '--server', await answering(review('clean'), 200, sync), '--offline', linked);
		await served(content, sync.sync.lastSyncedAt);
		expect((await look()).output).toContain('이 내용 폴더를 보고 있지 않습니다.');
		await served(linked, sync.sync.lastSyncedAt, join(content, '.git/worktrees/linked'), join(content, '.git'));
		const { code, output } = await look();
		expect(code, output).toBe(0);
		expect(output).toContain('동기화를 마쳤습니다.');
	});

	it('떠 있는 허브가 다른 내용 폴더를 보고 있으면 그 허브의 동기화로 마쳤다고 하지 않는다', async () => {
		const { pc, content, commit } = await traveller();
		commit(content);
		await served(content, new Date(0).toISOString());
		const { code, output } = await checkWith(pc, '--server', await answering(review('clean'), 200, synced()), '--offline', content);
		expect(code, output).toBe(1);
		expect(output).toContain('떠 있는 허브가 이 내용 폴더를 보고 있지 않습니다.');
		expect(output).not.toContain('동기화를 마쳤습니다.');
		expect(output).toContain('라이브에 아직 올리지 않은 저장이 1개 있습니다.\n');
	});

	it('허브가 보는 폴더를 통째로 복사한 폴더는 그 허브의 것으로 읽지 않는다', async () => {
		const { pc, content, commit } = await traveller();
		commit(content);
		const sync = synced();
		await served(content, sync.sync.lastSyncedAt);
		const copy = join(dirname(content), 'copy');
		await cp(content, copy, { recursive: true });
		const { code, output } = await checkWith(pc, '--server', await answering(review('clean'), 200, sync), '--offline', copy);
		expect(code, output).toBe(1);
		expect(output).toContain('떠 있는 허브가 이 내용 폴더를 보고 있지 않습니다.');
		expect(output).toContain('라이브에 아직 올리지 않은 저장이 1개 있습니다.\n');
	});

	it('동기화 기록을 읽지 못하면 없는 것으로 보고 점검을 마친다', async () => {
		const { pc, content } = await traveller();
		const records = ['c', 'd'].map((letter) => join(content, '.git', 'hub-sync-' + letter.repeat(64) + '.json'));
		await mkdir(records[0]);
		await writeFile(records[1], '{');
		const look = async () => checkWith(pc, '--server', await answering(review('clean'), 200, synced()), '--offline', content);
		const { code, output } = await look();
		expect(code, output).toBe(1);
		expect(output).toContain('이 내용 폴더를 보고 있지 않습니다.');
		expect(output).toContain('이 컴퓨터에만 있는 작업이 없습니다.');
		expect((await away(pc, content)).output).toContain('동기화를 마쳤습니다.');
	});

	it('Git 저장소가 아닌 폴더를 주면 알린다', async () => {
		const { pc } = await traveller();
		const { code, output } = await checkWith(pc, '--server', await answering(review('clean'), 200, synced()), '--offline', join(pc.home, 'nowhere'));
		expect(code, output).toBe(1);
		expect(output).toContain('내용 폴더가 아닙니다.');
	});
});

// 두 덱을 함께 보내는 구간 이동과 큰 매체 목록은 512 KiB 를 넘을 수 있다. 서비스로 설치하지 않고 pnpm start 로 띄운 허브도 그 요청을 받아야 한다.
it.each([['정하지 않으면 서비스와 같은 한도를', {}, '2105344'], ['정해 둔 값을', { BODY_SIZE_LIMIT: '9' }, '9']])('pnpm start 는 %s 서버에 준다', async (_, given, limit) => {
	const { hub } = await machine();
	await writeFile(join(hub, 'build/index.js'), 'process.stdout.write(process.env.BODY_SIZE_LIMIT ?? "");');
	const { scripts }: { scripts: { start: string } } = JSON.parse(await readFile(join(HUB, 'package.json'), 'utf8'));
	expect(execFileSync('/bin/sh', ['-c', scripts.start], { cwd: hub, env: { PATH: dirname(process.execPath), ...given }, encoding: 'utf8' })).toBe(limit);
});

/** 예제를 복사해 만든 내용 저장소에서 에이전트가 처음 읽는 글 */
const STARTER = join(HUB, 'examples/content/AGENTS.md');

it('사람이 읽는 글과 새 내용 저장소의 안내가 말하는 pnpm 명령이 모두 package.json 에 있다', async () => {
	const guide = join(HUB, 'docs/guide');
	const pages = [join(HUB, 'README.md'), STARTER, ...(await readdir(guide)).filter((name) => name.endsWith('.md')).map((name) => join(guide, name))];
	const { scripts }: { scripts: Record<string, string> } = JSON.parse(await readFile(join(HUB, 'package.json'), 'utf8'));
	// pnpm 자체의 명령
	const known = [...Object.keys(scripts), 'install', 'exec', 'runtime', 'bin'];
	const named = (await Promise.all(pages.map((page) => readFile(page, 'utf8'))))
		.flatMap((text) => [...text.matchAll(/\bpnpm ([a-z][\w:-]*)/g)].map((match) => match[1] ?? ''));
	expect(named).toContain('build');
	expect(named.filter((name) => !known.includes(name))).toEqual([]);
});

it('새 내용 저장소의 안내가 부르는 스킬이 모두 허브에 있다', async () => {
	const named = [...(await readFile(STARTER, 'utf8')).matchAll(/`([a-z]+-[a-z]+)`/g)].map((match) => match[1]);
	expect(named).toContain('authoring-decks');
	expect(await readdir(join(HUB, 'skills'))).toEqual(expect.arrayContaining(named));
});
