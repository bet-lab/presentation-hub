import { execFile, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { chmod, cp, mkdir, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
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
		[join(bin, 'ffmpeg')]: '#!/bin/sh\necho ffmpeg version 8\n',
		[join(bin, 'ffprobe')]: '#!/bin/sh\necho ffprobe version 8\n',
		[join(home, '.gitconfig')]: '[user]\n\tname = Student\n\temail = student@example.test\n'
	};
	for (const [path, text] of Object.entries(files)) {
		await mkdir(dirname(path), { recursive: true });
		await writeFile(path, text);
	}
	await Promise.all(['ffmpeg', 'ffprobe'].map((name) => chmod(join(bin, name), 0o755)));
	await symlink(which('git'), join(bin, 'git'));
	await cp(join(HUB, 'scripts/setup'), join(hub, 'scripts/setup'), { recursive: true });
	return { hub, bin, home };
}

/** 저장할 수 있는지 묻는 주소에 body 를 답하는 서버. 허브의 응답 꼴은 write-review 시험이 본다 */
async function answering(body: string): Promise<string> {
	const server = createServer((request, response) => {
		response.statusCode = request.url === '/api/hub/write-review' ? 200 : 404;
		response.end(body);
	}).listen(0, '127.0.0.1');
	await once(server, 'listening');
	cleanups.push(() => new Promise((done) => server.close(done)));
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
/** 서버를 주지 않으면 아무도 듣지 않는 포트를 본다 */
const check = (pc: Awaited<ReturnType<typeof machine>>, server = 'http://127.0.0.1:9') => checkWith(pc, '--server', server);

describe('설치 점검', () => {
	it('모두 갖추고 저장할 수 있는 허브가 떠 있으면 0 으로 끝나고 아무것도 쓰지 않는다', async () => {
		const pc = await machine();
		const before = await readdir(dirname(pc.hub), { recursive: true });
		const { code, output } = await check(pc, await answering(review('clean')));
		expect(code, output).toBe(0);
		expect(output).toContain('Google Chrome chrome 1.2');
		expect(output).toContain('떠 있는 허브에 저장할 수 있습니다.');
		expect(output).not.toMatch(/필요 |선택 /);
		expect(await readdir(dirname(pc.hub), { recursive: true })).toEqual(before);
	});

	it.each<[string, (pc: Awaited<ReturnType<typeof machine>>) => Promise<unknown>, string]>([
		['Git 이 없다', ({ bin }) => rm(join(bin, 'git')), 'Git이 없습니다.'],
		['Git 의 판이 낮다', async ({ bin }) => {
			await rm(join(bin, 'git'));
			await writeFile(join(bin, 'git'), '#!/bin/sh\necho git version 2.34.1\n', { mode: 0o755 });
		}, 'Git 2.34.1은 판이 낮아 저장할 수 없습니다.'],
		['Git 에 이름이 없다', ({ home }) => writeFile(join(home, '.gitconfig'), '[user]\n\temail = student@example.test\n'), 'user.name'],
		['Node 의 판이 낮다', ({ hub }) => writeFile(join(hub, 'package.json'), JSON.stringify({ engines: { node: '>=99.1' } })), '판이 낮습니다.'],
		['의존성이 없다', ({ hub }) => rm(join(hub, 'node_modules'), { recursive: true }), 'pnpm install'],
		['허브를 새로 받고 설치하지 않았다', ({ hub }) => writeFile(join(hub, 'pnpm-lock.yaml'), 'lock: 2\n'), '다시 설치하지 않았습니다.'],
		['Chrome 이 없다', ({ hub }) => writeFile(join(hub, 'node_modules/playwright/index.js'),
			"exports.chromium = { launch: async () => { throw new Error('distribution not found\\nmore'); } };"), 'distribution not found\n'],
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
		['저장을 멈췄으면 검토할 자리를 알린다', review('external', '외부 변경이 있습니다.'), '‘변경 검토’'],
		['허브가 아닌 프로그램이면 그렇게 알린다', '<!doctype html>', '허브가 아닌 프로그램']
	])('떠 있는 허브: %s', async (_, body, text) => {
		const { code, output } = await check(await machine(), await answering(body));
		expect(code, output).toBe(1);
		expect(output).toContain(text);
	});

	it('없어도 되는 것만 빠졌으면 알리기만 하고 0 으로 끝난다', async () => {
		const pc = await machine();
		await rm(join(pc.bin, 'ffprobe'));
		await writeFile(join(pc.hub, '.node-version'), '99.0.0\n');
		const { code, output } = await check(pc, await answering(review('disabled', '허브의 기본 예제는 읽기 전용입니다.')));
		expect(code, output).toBe(0);
		expect(output.match(/^ {2}선택 /gm)).toHaveLength(3);
		expect(output).toContain('pnpm runtime set node 99.0.0 -g');
	});

	it('허브가 떠 있지 않으면 띄우는 명령을 알린다', async () => {
		const { code, output } = await check(await machine());
		expect(code, output).toBe(0);
		expect(output).toContain('PRESENTATION_CONTENT=<내용 폴더>');
	});

	it('모르는 인자에는 쓰는 법을 내고 2 로 끝난다', async () => {
		const { code, output } = await checkWith(await machine(), 'http://127.0.0.1:3000');
		expect(code).toBe(2);
		expect(output).toContain('사용법');
	});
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
