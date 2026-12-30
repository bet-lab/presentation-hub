import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { chmod, cp, mkdir, readdir, readFile, readlink, rename, rm, stat, symlink, unlink, writeFile } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, onTestFinished } from 'vitest';
import { builderBarrier } from '../helpers/builder-barrier.ts';
import { HUB, tempDir } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';
import { copyFixtureContent } from '../helpers/content.ts';
import { startHub } from '../helpers/hub.ts';
import {
	fakeCheckout, fakeCommands, fakeEnv, fakeTailscale, runScript as runOps, serving, stateDir, STATUS_FAILS, writeRecord, type Run
} from '../helpers/ops.ts';

// macOS 의 서비스 틀과 설치 스크립트를 launchd·Tailscale 없이 본다(--dry-run 과 가짜 시스템 명령). 두 운영체제가 함께 쓰는
// 차례(ops/shared)의 규칙도 여기서 보고, systemd 에 닿는 것은 ops-linux.test.ts 에서 본다.
// 실제 설치와 재시작은 발표용 Mac 에서 docs/checks/hub-service.md 의 절차로 본다.

const SWAP_BUILDER = fileURLToPath(new URL('../helpers/swap-builder.ts', import.meta.url));

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
	for (const cleanup of cleanups.splice(0).toReversed()) await cleanup();
});

const runScript = (script: string, args: string[], env: Record<string, string>): Run => runOps('macos', script, args, env);

/** 원격 origin 하나를 둔 빈 Git 저장소 */
async function remoteRepo(root: string): Promise<string> {
	await mkdir(root);
	await gitIn(root)('init', '--quiet', '-b', 'main');
	await gitIn(root)('remote', 'add', 'origin', root + '.git');
	return root;
}

// 빈 홈과 가짜 명령으로 설치와 걷기의 쓰기 경로까지 실행한다. 주지 않으면 Serve 항목은 설치 전부터 있던 것이다.
async function installation(curl = 'echo 200', status: unknown = serving(18002, 'http://127.0.0.1:18001')) {
	const ts = await fakeTailscale(status);
	const bin = dirname(ts.bin);
	await fakeCommands(bin, {
		uname: 'echo Darwin',
		// 자동 갱신의 정의에서 돌리는 스크립트를 읽는 요청에는, 시험이 정의 대신 적어 둔 경로를 답한다
		plutil: 'if [ "$1" = -extract ]; then [ "$2" = ProgramArguments.1 ] && exec cat "$6"; exit 1; fi; if [ "${REJECT_PLIST-}" = 1 ]; then cat "$2" >&2; exit 1; fi',
		launchctl: 'case "$1" in print) test -f "$HOME/running" || exit 113; echo "pid = 123" ;; bootstrap) touch "$HOME/running" ;; bootout) mv "$HOME/running" "$HOME/stopped" ;; esac',
		curl,
		lsof: 'echo 123',
		// macOS 의 lsof 는 다른 계정의 프로그램을 보이지 않아, 듣는 곳은 netstat 으로 본다
		netstat: '[ "$*" = "-an -p tcp" ] || exit 2; if [ -f "$HOME/running" ]; then echo "tcp4 0 0 127.0.0.1.18001 *.* LISTEN"; fi; cat "$HOME/ports" 2>/dev/null || :',
		pnpm: 'test -f build/index.js',
		sleep: ''
	});
	const env = fakeEnv(ts);
	const state = stateDir('macos', ts.home);
	const plist = join(ts.home, 'Library/LaunchAgents/dev.presentation-hub.probe.plist');
	const checkout = (name: string): Promise<string> => fakeCheckout(bin, name);
	const install = (hub: string, ...args: string[]) =>
		runScript('install.sh', ['--name', 'probe', '--port', '18001', '--https-port', '18002', '--checkout', hub, ...args], env);
	const check = async (hub: string, expected: string, ...args: string[]) => {
		const result = install(hub, ...args);
		expect(result.status, result.stderr).toBe(0);
		const xml = await readFile(plist, 'utf8');
		for (const kind of ['cache', 'data']) {
			const key = 'HUB_' + kind.toUpperCase() + '_DIR';
			const value = new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`).exec(xml)?.[1];
			expect(value).toBe(join(expected, kind));
		}
	};
	const separate = (hub: string, content = join(hub, 'examples/content')) =>
		join(state, 'roots', createHash('sha256').update(JSON.stringify([hub, content])).digest('hex'));
	return { ts, state, plist, env, checkout, install, check, separate };
}

describe('서비스 틀과 설치 스크립트', () => {
	it.each([
		{ scenario: '307 뒤 최종 200', code: '200', curlStatus: 0, error: '' },
		{ scenario: '200 헤더 뒤 전송 중단', code: '200', curlStatus: 18, error: '응답을 끝까지 받지 못했다(curl 종료 코드 18)' },
		{ scenario: '307 뒤 응답 대기 시간 초과', code: '307', curlStatus: 28, error: '응답을 끝까지 받지 못했다(curl 종료 코드 28)' },
		{ scenario: '최종 404', code: '404', curlStatus: 0, error: '200 으로 답하지 않는다(404)' },
		{ scenario: '연결 오류', code: '000', curlStatus: 7, error: '응답을 끝까지 받지 못했다(curl 종료 코드 7)' }
	])('install.sh 의 HTTPS 확인: $scenario', async ({ code, curlStatus, error }) => {
		const url = 'https://hub.example.test:18002/';
		const { checkout, install } = await installation(`case "$*" in
		'-fs -o /dev/null --max-time 5 http://127.0.0.1:18001/') exit 0 ;;
		'-sSL -H x-hub-check: 1 -o /dev/null -w %{http_code} --max-time 15 ${url}') printf '%s' '${code}'; exit ${curlStatus} ;;
		*) printf '예상 밖의 curl 인자: %s\\n' "$*" >&2; exit 2 ;;
		esac`);
		const result = install(await checkout('hub'));
		if (error === '') {
			expect(result.status, result.stderr).toBe(0);
			expect(result.stdout).toContain(`주소: ${url}`);
		} else {
			expect(result.status, result.stderr).toBe(1);
			expect(result.stdout).not.toMatch(/^(서비스|주소): /m);
			expect(result.stderr).toContain(`${error}: ${url}`);
		}
	});

	it('직접 넘긴 훅 진단값은 실제 내용 서비스의 소유자 전용 plist에만 보존한다', async () => {
		const { ts, state, plist, env, checkout, install } = await installation();
		const root = await checkout('hub');
		const content = join(ts.home, 'content');
		await mkdir(content);
		const proof = 'opaque-sample[한글 "a&b" <x> $& @@PORT@@]';
		env.HUB_WRITER_HOOK_PROOF = proof;
		const run = (...args: string[]) => {
			const result = install(root, ...args);
			expect(result.stdout + result.stderr).not.toContain('opaque-sample');
			expect(result.status, result.stderr).toBe(0);
			return result.stdout;
		};
		const preview = run('--content', content, '--dry-run');
		expect(preview).not.toContain('HUB_WRITER_HOOK_PROOF');
		await expect(stat(plist)).rejects.toMatchObject({ code: 'ENOENT' });
		run();
		expect(await readFile(plist, 'utf8')).not.toContain('HUB_WRITER_HOOK_PROOF');
		const alias = join(ts.home, 'example-alias');
		await symlink(join(root, 'examples/content'), alias);
		run('--content', alias);
		expect(await readFile(plist, 'utf8')).not.toContain('HUB_WRITER_HOOK_PROOF');
		const oldTemp = plist + '.tmp';
		await writeFile(oldTemp, '기존 파일', { mode: 0o644 });
		run('--content', content);
		expect((await stat(plist)).mode & 0o777).toBe(0o600);
		expect(await readFile(oldTemp, 'utf8')).toBe('기존 파일');
		const xml = await readFile(plist, 'utf8');
		expect(xml).toContain('<key>HUB_WRITER_HOOK_PROOF</key>');
		expect(xml).toContain('<string>opaque-sample[한글 &quot;a&amp;b&quot; &lt;x&gt; $&amp; @@PORT@@]</string>');
		if (process.platform === 'darwin') {
			// 운영자가 미리보기에서 추출한 PATH로 진단했을 때 실제 서비스도 같은 Git을 찾는다.
			const extract = ['-extract', 'EnvironmentVariables.PATH', 'raw', '-o', '-', '--'];
			const planned = spawnSync('plutil', [...extract, '-'], { encoding: 'utf8', input: preview.slice(preview.indexOf('<?xml')) });
			const installed = spawnSync('plutil', [...extract, plist], { encoding: 'utf8' });
			expect(planned.status).toBe(0);
			expect(installed.status).toBe(0);
			expect(planned.stdout.trim()).not.toBe('');
			expect(planned.stdout).toBe(installed.stdout);
			const value = spawnSync('plutil', ['-extract', 'EnvironmentVariables.HUB_WRITER_HOOK_PROOF', 'raw', '-o', '-', plist], { encoding: 'utf8' });
			expect(value.status).toBe(0);
			expect(value.stdout.trimEnd()).toBe(proof);
		}
		expect(await readFile(join(state, 'service.json'), 'utf8')).not.toContain('opaque-sample');
		await expect(stat(join(ts.home, 'exposed'))).rejects.toMatchObject({ code: 'ENOENT' });
		env.REJECT_PLIST = '1';
		const rejected = install(root, '--content', content);
		expect(rejected.status).toBe(1);
		expect(rejected.stdout + rejected.stderr).not.toContain('opaque-sample');
		expect(await readdir(dirname(plist))).toHaveLength(2);
		expect(await readFile(plist, 'utf8')).toBe(xml);
		delete env.REJECT_PLIST;
		delete env.HUB_WRITER_HOOK_PROOF;
		run('--content', content);
		expect(await readFile(plist, 'utf8')).not.toContain('HUB_WRITER_HOOK_PROOF');
	});

	it('동기화 설정은 설치할 때 준 원격 이름과 매체 폴더만 기록하고, 빼고 다시 설치하면 걷는다', async () => {
		const { ts, plist, checkout, install } = await installation();
		const root = await checkout('hub');
		const content = await remoteRepo(join(ts.home, 'content'));
		// 서버는 링크를 거친 매체 폴더를 거절한다. 링크로 주어도 실제 폴더의 경로를 기록해야 한다
		const store = join(ts.home, '매체 "a&b"');
		await mkdir(store);
		const alias = join(ts.home, 'store');
		await symlink(store, alias);
		const read = (xml: string) => ['HUB_SYNC_REMOTE', 'HUB_MEDIA_STORE'].map((key) =>
			new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`).exec(xml)?.[1]);
		const written = ['origin', realpathSync.native(store).replaceAll('&', '&amp;').replaceAll('"', '&quot;')];
		const run = (...args: string[]) => {
			const result = install(root, '--content', content, ...args);
			expect(result.status, result.stderr).toBe(0);
			return result.stdout;
		};
		const sync = ['--sync-remote', 'origin', '--media-store', alias];
		expect(read(run(...sync, '--dry-run'))).toEqual(written);
		await expect(stat(plist)).rejects.toMatchObject({ code: 'ENOENT' });
		run(...sync);
		expect(read(await readFile(plist, 'utf8'))).toEqual(written);
		if (process.platform === 'darwin') {
			const value = spawnSync('plutil', ['-extract', 'EnvironmentVariables.HUB_MEDIA_STORE', 'raw', '-o', '-', plist], { encoding: 'utf8' });
			expect(value.status).toBe(0);
			expect(value.stdout.trimEnd()).toBe(realpathSync.native(store));
		}
		run('--sync-remote', 'origin');
		expect(read(await readFile(plist, 'utf8'))).toEqual(['origin', undefined]);
		run();
		expect(await readFile(plist, 'utf8')).not.toMatch(/HUB_SYNC_REMOTE|HUB_MEDIA_STORE/);
	});

	it('서버가 받지 않을 동기화 설정이면 까닭을 내고 아무것도 읽거나 바꾸지 않고 멈춘다', async () => {
		const ts = await fakeTailscale({});
		const content = await remoteRepo(join(ts.home, 'content'));
		const other = await remoteRepo(join(ts.home, 'other'));
		const store = join(ts.home, 'store');
		const dev = await remoteRepo(join(ts.home, 'dev'));
		await gitIn(dev)('symbolic-ref', 'HEAD', 'refs/heads/dev');
		for (const path of [store, join(store, 'media'), join(content, 'media')]) await mkdir(path);
		const locked = [0o000, 0o500].map((mode) => ({ mode, path: join(ts.home, 'locked-' + mode.toString(8)) }));
		for (const { path, mode } of locked) await mkdir(path, { mode });
		const sync = (remote: string, folder: string) => ['--content', content, '--sync-remote', remote, '--media-store', folder];
		const cases: [string, string[]][] = [
			['--sync-remote 에 내용 저장소의 원격 이름을 준다', ['--content', content, '--media-store', store]],
			// 빈 셸 변수를 그대로 넘긴 설치가 동기화를 켜지 않거나 매체를 다른 곳으로 보내는 채로 조용히 끝나지 않아야 한다
			['--sync-remote 에 내용 저장소의 원격 이름을 준다', sync('', '')],
			['--media-store 의 값이 비었다', sync('origin', '')],
			['--media-store 의 값이 빠졌다', ['--content', content, '--sync-remote', 'origin', '--media-store']],
			['--sync-remote 의 값이 빠졌다', ['--content', content, '--sync-remote', '--media-store', store]],
			['원격 이름', sync('-origin', store)],
			['원격 이름', sync('https://example.test/x.git', store)],
			["원격 'upstream' 을 쓸 수 없다", sync('upstream', store)],
			["원격 'upstream' 을 쓸 수 없다", ['--content', content, '--sync-remote', 'upstream']],
			['매체 폴더가 없다', sync('origin', join(ts.home, 'missing'))],
			// 내용 폴더 안, 내용 폴더를 품은 폴더, 다른 Git 저장소, 디스크의 뿌리
			...[join(content, 'media'), ts.home, other, '/'].map((folder): [string, string[]] => ['겹치지 않는 폴더', sync('origin', folder)]),
			...locked.map(({ path }): [string, string[]] => ['읽고 쓸 수 없다(EACCES)', sync('origin', path)]),
			// 서버는 저장소의 맨 위이고 main 을 체크아웃한 내용 폴더만 동기화한다
			...[store, join(content, 'media')].map((folder): [string, string[]] => [
				'맨 위 폴더가 아니다', ['--content', folder, '--sync-remote', 'origin', '--media-store', join(store, 'media')]
			]),
			['main 브랜치가 체크아웃돼 있지 않다', ['--content', dev, '--sync-remote', 'origin', '--media-store', store]],
			['예제 내용', ['--sync-remote', 'origin', '--media-store', store]]
		];
		for (const [message, args] of cases) {
			const r = runScript('install.sh', ['--dry-run', '--name', 'probe', '--port', '18001', '--https-port', '18002', ...args], {
				HOME: ts.home,
				HUB_TAILSCALE: ts.bin
			});
			expect(r.status, args.join(' ')).toBe(1);
			expect(r.stderr, args.join(' ')).toContain(message);
		}
		expect(await ts.calls()).toEqual([]);
	});

	it('동기화 설정 확인은 의존성을 설치하지 않은 체크아웃에서도 돈다', async () => {
		const tmp = await tempDir('ph-sync-');
		cleanups.push(tmp.cleanup);
		const hub = join(tmp.dir, 'hub');
		for (const path of ['package.json', 'scripts/verify-sync-settings.ts', 'src/platform', 'src/slices/media']) {
			await cp(join(HUB, path), join(hub, path), { recursive: true });
		}
		const content = await remoteRepo(join(tmp.dir, 'content'));
		const store = join(tmp.dir, 'store');
		await mkdir(store);
		const r = spawnSync(process.execPath, [join(hub, 'scripts/verify-sync-settings.ts'), content, hub, 'origin', store], { encoding: 'utf8' });
		expect(r.status, r.stderr).toBe(0);
	});

	it('plist 틀을 채우면 RunAtLoad·KeepAlive 가 참이고 ProcessType 이 Interactive, HOST 가 127.0.0.1 이며 리포에 박힌 기기 경로가 없다', async () => {
		// 리포의 ops 파일에는 기기의 경로와 테일넷 이름을 적지 않는다. 모두 설치할 때 받는다
		const ops = join(HUB, 'ops');
		const files = (await readdir(ops, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile() && entry.name !== 'README.md');
		expect(new Set(files.map((entry) => entry.parentPath))).toEqual(new Set(['linux', 'macos', 'shared'].map((dir) => join(ops, dir))));
		for (const { parentPath, name } of files) {
			const text = await readFile(join(parentPath, name), 'utf8');
			expect(text, name).not.toMatch(/\/(Users|home|private|var|Volumes|opt)\/|\.ts\.net\b/);
		}
		const template = await readFile(join(ops, 'macos/presentation-hub.plist.template'), 'utf8');
		expect(template).not.toMatch(/<string>\//);

		const ts = await fakeTailscale({});
		const content = await tempDir('ph-ops-content-');
		cleanups.push(content.cleanup);
		const r = runScript('install.sh', ['--name', 'probe', '--port', '18001', '--https-port', '18002', '--content', content.dir, '--dry-run'], {
			HOME: ts.home,
			HUB_TAILSCALE: ts.bin
		});
		expect(r.status, r.stderr).toBe(0);
		const plist = r.stdout.slice(r.stdout.indexOf('<?xml'));
		const value = (key: string): string | undefined =>
			new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`).exec(plist)?.[1];
		expect(plist).toMatch(/<key>RunAtLoad<\/key>\s*<true\/>/);
		expect(plist).toMatch(/<key>KeepAlive<\/key>\s*<true\/>/);
		expect(value('ProcessType')).toBe('Interactive');
		expect(value('HOST')).toBe('127.0.0.1');
		expect(value('PORT')).toBe('18001');
		expect(value('Label')).toBe('dev.presentation-hub.probe');
		expect(value('WorkingDirectory')).toBe(HUB);
		expect(value('PRESENTATION_CONTENT')).toBe(realpathSync(content.dir));
		expect(value('HUB_CACHE_DIR')).toBe(join(ts.home, 'Library/Application Support/presentation-hub/probe/cache'));
		expect(value('HUB_DATA_DIR')).toBe(join(ts.home, 'Library/Application Support/presentation-hub/probe/data'));
		expect(value('BODY_SIZE_LIMIT')).toBe('2105344');
		expect(value('StandardOutPath')).toBe(join(ts.home, 'Library/Logs/presentation-hub/probe.log'));
		expect(value('StandardErrorPath')).toBe(value('StandardOutPath'));
		// 서비스는 링크를 푼 node 로 프로덕션 빌드를 실행한다
		const program = /<key>ProgramArguments<\/key>\s*<array>\s*<string>([^<]*)<\/string>\s*<string>([^<]*)<\/string>\s*<\/array>/.exec(plist);
		expect(program?.slice(1)).toEqual([realpathSync(process.execPath), 'build/index.js']);
		// 서비스의 PATH 는 node 의 폴더를 담는다(빌더가 띄우는 pnpm 과 git 도 그 PATH 에서 찾는다)
		expect(value('PATH')?.split(':')).toContain(dirname(realpathSync(process.execPath)));
		expect(plist).not.toContain('@@');
		if (process.platform === 'darwin') {
			const file = join(ts.home, 'probe.plist');
			await writeFile(file, plist);
			const lint = spawnSync('plutil', ['-lint', file], { encoding: 'utf8' });
			expect(lint.status, lint.stdout + lint.stderr).toBe(0);
		}
		// 확인만 했다. Serve 는 읽기만 했다
		expect(await ts.calls()).toEqual(['serve status --json']);
	});

	it('같은 이름도 실제 허브·내용 쌍마다 캐시와 데이터를 나누고 걷은 뒤에도 처음 자리를 다시 쓴다', async () => {
		const { ts, state, plist, env, checkout, install, check, separate } = await installation();
		const a = await checkout('hub A');
		const b = await checkout('hub B');
		const example = join(a, 'examples/content');
		const alias = join(ts.home, 'alias');
		await symlink(a, alias);
		await check(a, state);
		await writeFile(join(state, 'data/keep'), 'A');
		await check(alias, state, '--content', join(alias, 'examples/content'));
		const preview = install(b, '--dry-run');
		expect(preview.status, preview.stderr).toBe(0);
		expect(preview.stdout).toContain(join(separate(b), 'cache'));
		expect(await readdir(state)).not.toContain('roots');
		await check(b, separate(b));
		await writeFile(join(separate(b), 'cache/keep'), 'B');
		await check(b, separate(b, example), '--content', example);
		expect(runScript('uninstall.sh', ['--name', 'probe'], env).status).toBe(0);
		await check(b, separate(b));
		expect(await readFile(join(separate(b), 'cache/keep'), 'utf8')).toBe('B');
		await check(a, state);
		expect(await readFile(join(state, 'data/keep'), 'utf8')).toBe('A');
		expect(await ts.calls()).not.toContain('serve --https=18002 off');

		const before = await readFile(plist, 'utf8');
		await symlink(state, separate(a, b));
		const blocked = install(a, '--content', b);
		expect(blocked.status).toBe(1);
		expect(blocked.stderr).toContain('링크');
		expect(await readFile(plist, 'utf8')).toBe(before);
	});

	it('걷으면 떠 있는 서비스를 내리고 정의를 지운다', async () => {
		const { ts, plist, env, checkout, install } = await installation();
		expect(install(await checkout('hub')).status).toBe(0);
		expect(await readdir(ts.home)).toContain('running');
		const r = runScript('uninstall.sh', ['--name', 'probe'], env);
		expect(r.status, r.stderr).toBe(0);
		expect(await readdir(ts.home)).not.toContain('running');
		expect(existsSync(plist)).toBe(false);
	});

	// plist 가 남으면 launchd 가 다음에 로그인할 때 서비스를 다시 띄워 그 프로그램과 포트를 겨룬다
	it('띄우는 사이에 다른 프로그램이 --port 를 차지하면 서비스를 내리고 plist 도 지운다', async () => {
		const { ts, plist, checkout, install } = await installation('exit 7', {});
		await fakeCommands(dirname(ts.bin), {
			lsof: 'echo 77', sleep: '', netstat: 'if [ -f "$HOME/running" ]; then echo "tcp4 0 0 *.18001 *.* LISTEN"; fi'
		});
		const r = install(await checkout('hub'));
		expect(r.status).toBe(1);
		expect(r.stderr).toContain('다른 프로그램이 이미 쓰는 포트다: 127.0.0.1:18001');
		expect(await readdir(ts.home)).toContain('stopped');
		expect(existsSync(plist)).toBe(false);
	});

	it('듣는 프로세스를 읽지 못한 것만으로는 서비스를 내리지 않는다', async () => {
		const { ts, plist, checkout, install } = await installation('echo 200', {});
		await fakeCommands(dirname(ts.bin), { lsof: 'exit 1', sleep: '' });
		const r = install(await checkout('hub'));
		expect(r.status).toBe(1);
		expect(r.stderr).toContain('이 서비스(pid 123)인지 확인하지 못했다');
		expect(await readdir(ts.home)).toContain('running');
		expect(existsSync(plist)).toBe(true);
	});

	it('로그인한 화면이 없어 launchd 에 그 계정의 자리가 없으면 내릴 서비스도 없는 것으로 보고 걷는다', async () => {
		const { ts, plist, env, checkout, install } = await installation('echo 200', {});
		expect(install(await checkout('hub')).status).toBe(0);
		await fakeCommands(dirname(ts.bin), { sleep: '', launchctl: 'exit 112' });
		const r = runScript('uninstall.sh', ['--name', 'probe'], env);
		expect(r.status, r.stderr).toBe(0);
		expect(existsSync(plist)).toBe(false);
	});

	it.each([
		['bootout 이 되면', 'mv "$HOME/running" "$HOME/stopped"', '허브가 인터넷에 열려 있어(HTTPS 포트 8443) 서비스를 내렸다', false],
		['bootout 도 안 되면', 'exit 5', '허브가 인터넷에 열려 있는데(HTTPS 포트 8443) 서비스를 내리지 못했다', true]
	])('launchd 가 서비스의 상태를 답하지 않아도 내려 보고, %s 그 결과대로 알린다', async (_when, bootout, message, kept) => {
		const { ts, plist, checkout, install } = await installation('echo 200', {});
		const open = join(ts.home, 'open.json');
		await writeFile(open, JSON.stringify({ ...serving(8443, 'http://127.0.0.1:18001') as object, AllowFunnel: { 'hub.example.test:8443': true } }));
		await fakeCommands(dirname(ts.bin), {
			sleep: '',
			launchctl: `case "$1" in
print) test -f "$HOME/running" || exit 113; exit 5 ;;
bootstrap) touch "$HOME/running"; cp '${open}' '${join(dirname(ts.bin), 'status.json')}' ;;
bootout) ${bootout} ;;
esac`
		});
		const r = install(await checkout('hub'));
		expect(r.status).toBe(1);
		expect(r.stderr).toContain(message);
		expect(r.stderr.includes('서비스를 내렸다')).toBe(!kept);
		expect(existsSync(plist)).toBe(kept);
	});

	it.each([
		['다른 기기에서 닿는 주소에서 듣는 프로그램이 있으면 멈춘다', '*.18002 *.* LISTEN', 1],
		['이 기기 안에서만 듣는 프로그램은 막지 않는다', '127.0.0.1.18002 *.* LISTEN', 0],
		['그 포트를 쓰는 나가는 연결은 막지 않는다', '100.64.0.1.18002 192.0.2.7.443 ESTABLISHED', 0]
	])('HTTPS 포트에서 %s', async (_rule, connection, status) => {
		const { ts, checkout, install } = await installation('echo 200', {});
		await writeFile(join(ts.home, 'ports'), `tcp4 0 0 ${connection}\n`);
		const r = install(await checkout('hub'));
		expect(r.status, r.stderr).toBe(status);
		expect((await ts.calls()).filter((call) => call.startsWith('serve --bg'))).toHaveLength(status === 0 ? 1 : 0);
	});

	it('설치와 모의 실행이 대소문자·한글 조합·링크를 실제 허브와 내용 폴더의 이름으로 기록한다', async () => {
		const { ts, state, plist, checkout, install, check, separate } = await installation();
		const hub = await checkout('Hub');
		const otherHub = join(dirname(hub), 'hub');
		if (!existsSync(otherHub)) await checkout('hub');
		const content = join(ts.home, '발표'.normalize('NFD'));
		const otherContent = join(ts.home, '발표'.normalize('NFC'));
		await mkdir(content);
		if (!existsSync(otherContent)) await mkdir(otherContent);
		const link = join(ts.home, 'link');
		await symlink(otherContent, link);
		const a = realpathSync.native(otherHub);
		const b = realpathSync.native(otherContent);
		await check(otherHub, state, '--content', link);
		const xml = await readFile(plist, 'utf8');
		expect(xml).toContain('<string>' + a + '</string>');
		expect(xml).toContain('<string>' + b + '</string>');
		const marker = join(state, 'roots.sha256');
		const owner = await readFile(marker, 'utf8');
		expect(join(state, 'roots', owner.trim())).toBe(separate(a, b));
		await writeFile(join(state, 'data/keep'), 'A');
		const root = a === hub && b === content ? state : separate(hub, content);
		const preview = install(hub, '--content', content, '--dry-run');
		expect(preview.status, preview.stderr).toBe(0);
		expect(preview.stdout).toContain(join(root, 'data'));
		await check(hub, root, '--content', content);
		await unlink(link);
		await symlink(join(hub, 'examples/content'), link);
		await check(hub, separate(hub), '--content', link);
		expect(await readFile(marker, 'utf8')).toBe(owner);
		expect(await readFile(join(state, 'data/keep'), 'utf8')).toBe('A');
	});

	it('소유 기록이 없으면 이전 plist의 실제 경로와 보관본이 맞을 때만 물려받는다', async () => {
		const { state, plist, checkout, check, separate } = await installation();
		const hub = await checkout('OldHub');
		const alias = join(dirname(hub), 'oldhub');
		await check(hub, state);
		await unlink(join(state, 'roots.sha256'));
		await writeFile(plist, (await readFile(plist, 'utf8')).replaceAll(hub, alias));
		const shelf = join(state, 'data/bakes/demo');
		await mkdir(shelf, { recursive: true });
		const prefix = createHash('sha256').update(JSON.stringify([hub, join(hub, 'examples/content'), 'demo'])).digest('hex');
		const target = '.bake-' + prefix + '-previous';
		await symlink(target, join(shelf, '.current'));
		await check(hub, existsSync(alias) ? state : separate(hub));
		expect(await readlink(join(shelf, '.current'))).toBe(target);
	});

	it.each(['사라짐', '링크로 교체'])('이전 설치의 허브가 %s 상태면 새 대상에 소유권을 넘기지 않는다', async (change) => {
		const { state, checkout, check, separate } = await installation();
		const hub = await checkout('original');
		const moved = join(dirname(hub), 'moved');
		await check(hub, state);
		await unlink(join(state, 'roots.sha256'));
		await rename(hub, moved);
		if (change === '링크로 교체') await symlink(moved, hub);
		await check(moved, separate(moved));
		expect(await readdir(state)).not.toContain('roots.sha256');
	});

	it('기존에 다른 표기로 확정한 소유 기록은 현재 plist가 같은 폴더를 가리켜도 바꾸지 않는다', async () => {
		const { state, checkout, check, separate } = await installation();
		const hub = await checkout('Source');
		await check(hub, state);
		const marker = join(state, 'roots.sha256');
		const old = join(dirname(hub), 'source');
		const hash = createHash('sha256').update(JSON.stringify([old, join(old, 'examples/content')])).digest('hex');
		await writeFile(marker, hash + '\n');
		await writeFile(join(state, 'data/keep'), '기존 판');
		await check(hub, separate(hub));
		expect(await readFile(marker, 'utf8')).toBe(hash + '\n');
		expect(await readFile(join(state, 'data/keep'), 'utf8')).toBe('기존 판');
	});

	it('빌드 중 같은 경로의 내용 폴더가 교체되면 기존 plist와 소유 기록을 바꾸지 않는다', async () => {
		const { ts, state, plist, env, checkout, install, check } = await installation();
		const hub = await checkout('app');
		await check(hub, state);
		const xml = await readFile(plist, 'utf8');
		const owner = await readFile(join(state, 'roots.sha256'), 'utf8');
		const content = join(ts.home, 'content');
		await mkdir(content);
		await writeFile(env.HUB_PNPM, '#!/bin/sh\nif [ "$1" = build ]; then mv "$HOME/content" "$HOME/old" && mkdir "$HOME/content"; fi\n');
		const result = install(hub, '--content', content);
		expect(result.status).toBe(1);
		expect(result.stderr).toContain('빌드 중 허브나 내용 폴더가 바뀌었다');
		expect(await readdir(state)).not.toContain('roots');
		expect(await readFile(plist, 'utf8')).toBe(xml);
		expect(await readFile(join(state, 'roots.sha256'), 'utf8')).toBe(owner);
	});

	it('이전 설치의 plist 로 첫 쌍을 복원하고 serveOwned 가 없는 기록은 그대로 둔다', async () => {
		const { ts, state, plist, checkout, check, separate } = await installation();
		const a = await checkout('A & B');
		const b = await checkout('other');
		await check(a, state);
		await unlink(join(state, 'roots.sha256'));
		await writeFile(plist, (await readFile(plist, 'utf8')).replace(/(<key>PRESENTATION_CONTENT<\/key>\s*<string>)[^<]*/, '$1'));
		await writeFile(join(state, 'service.json'), '{"name":"probe","port":18001,"httpsPort":18002}');
		await check(b, separate(b));
		await check(a, state);
		expect(JSON.parse(await readFile(join(state, 'service.json'), 'utf8'))).not.toHaveProperty('serveOwned');
		expect(await ts.calls()).not.toContain('serve --https=18002 off');
	});

	it('이전 판에서 이미 다른 허브의 보관본을 물려받았으면 plist 만으로 기존 폴더를 차지하지 않는다', async () => {
		const { state, checkout, check, separate } = await installation();
		const a = await checkout('first');
		await check(a, state);
		await unlink(join(state, 'roots.sha256'));
		const shelf = join(state, 'data/bakes/demo');
		await mkdir(shelf, { recursive: true });
		await symlink('.bake-unknown', join(shelf, '.current'));
		await check(a, separate(a));
		expect(await readlink(join(shelf, '.current'))).toBe('.bake-unknown');
		expect(await readdir(state)).not.toContain('roots.sha256');
	});

	it('소유가 불명인 이전 자료와 분리할 자리에 먼저 있던 자료를 덮지 않는다', async () => {
		const { state, checkout, install, check, separate } = await installation();
		const a = await checkout('first');
		const b = await checkout('second');
		await mkdir(join(state, 'cache'), { recursive: true });
		await writeFile(join(state, 'cache/keep'), 'unknown');
		await check(a, separate(a));
		await check(a, separate(a));
		expect(await readFile(join(state, 'cache/keep'), 'utf8')).toBe('unknown');
		await mkdir(join(separate(b), 'data'), { recursive: true });
		expect(install(b).status).toBe(1);
		expect(await readdir(separate(b))).toEqual(['data']);
	});

	it('install.sh --dry-run 은 이미 다른 대상이 쓰는 HTTPS 포트에서 멈추고, 아니면 그 항목 하나만 더하는 명령을 낸다', async () => {
		const args = ['--name', 'probe', '--port', '18001', '--https-port', '18002', '--dry-run'];

		const taken = await fakeTailscale(serving(18002, 'http://127.0.0.1:3000'));
		const refused = runScript('install.sh', args, { HOME: taken.home, HUB_TAILSCALE: taken.bin });
		expect(refused.status).toBe(1);
		expect(refused.stderr).toMatch(/HTTPS 포트 18002 를 이미 다른 대상이 쓴다/);
		expect(refused.stdout).toBe('');
		expect(await taken.calls()).toEqual(['serve status --json']);

		// 같은 포트에 경로가 여럿이면(다른 프로젝트의 경로가 섞였으면) 이 허브의 대상이 있어도 멈춘다
		const mixed = await fakeTailscale({
			TCP: { '18002': { HTTPS: true } },
			Web: { 'hub.example.test:18002': { Handlers: { '/': { Proxy: 'http://127.0.0.1:18001' }, '/other': { Proxy: 'http://127.0.0.1:3000' } } } }
		});
		expect(runScript('install.sh', args, { HOME: mixed.home, HUB_TAILSCALE: mixed.bin }).status).toBe(1);

		const free = await fakeTailscale(serving(443, 'http://127.0.0.1:3000'));
		const added = runScript('install.sh', args, { HOME: free.home, HUB_TAILSCALE: free.bin });
		expect(added.status, added.stderr).toBe(0);
		const serveLines = added.stdout.split('\n').filter((line) => line.includes(' serve '));
		expect(serveLines).toEqual([`would: ${free.bin} serve --bg --https=18002 http://127.0.0.1:18001`]);
		expect(added.stdout).not.toMatch(/reset|funnel|\boff\b/);
		expect(await free.calls()).toEqual(['serve status --json']);

		// 이 허브의 항목이 이미 있으면 다시 더하지 않는다
		const same = await fakeTailscale(serving(18002, 'http://127.0.0.1:18001'));
		const kept = runScript('install.sh', args, { HOME: same.home, HUB_TAILSCALE: same.bin });
		expect(kept.status, kept.stderr).toBe(0);
		expect(kept.stdout).toMatch(/^keep: Serve 의 HTTPS 포트 18002 는 이미 http:\/\/127\.0\.0\.1:18001 로 이어진다$/m);
		expect(kept.stdout.split('\n').filter((line) => line.startsWith('would:') && line.includes(' serve '))).toEqual([]);

		// Serve 상태를 읽지 못하면 비었다고 보지 않고 멈춘다
		const broken = await fakeTailscale(STATUS_FAILS);
		const unread = runScript('install.sh', args, { HOME: broken.home, HUB_TAILSCALE: broken.bin });
		expect(unread.status).toBe(1);
		expect(unread.stderr).toMatch(/Serve 상태를 읽지 못했다/);
		expect(unread.stdout).toBe('');
	});

	it.each([
		['다른 프로그램이 127.0.0.1 에서 그 포트를 들으면', 'tcp4 0 0 127.0.0.1.18001 *.* LISTEN', 'echo 77', '다른 프로그램이 이미 쓰는 포트다: 127.0.0.1:18001'],
		['다른 계정의 프로그램이 모든 주소에서 그 포트를 들으면', 'tcp46 0 0 *.18001 *.* LISTEN', '', '다른 프로그램이 이미 쓰는 포트다: 127.0.0.1:18001'],
		['듣는 포트를 읽지 못하면', null, 'echo 123', '듣는 포트를 읽지 못했다']
	])('install.sh 는 %s 빌드하지 않고 멈춘다', async (_when, listener, lsof, message) => {
		const { ts, plist, checkout, install } = await installation();
		const hub = await checkout('hub');
		await fakeCommands(dirname(ts.bin), { lsof, pnpm: 'touch "$HOME/built"', ...(listener === null && { netstat: 'exit 1' }) });
		if (listener !== null) await writeFile(join(ts.home, 'ports'), listener + '\n');
		const r = install(hub);
		expect(r.status).toBe(1);
		expect(r.stderr).toContain(message);
		expect(await readdir(ts.home)).not.toContain('built');
		await expect(stat(plist)).rejects.toMatchObject({ code: 'ENOENT' });
	});

	it('--built 는 의존성 설치와 빌드 없이 체크아웃에 있는 빌드로 띄우고, 빌드가 없으면 서비스를 내리지 않는다', async () => {
		const { ts, state, env, checkout, install } = await installation();
		const hub = await checkout('hub');
		await fakeCommands(dirname(ts.bin), { pnpm: 'touch "$HOME/built"; exit 1', curl: 'echo "$*" >> "$HOME/asked"; echo 200' });
		const r = install(hub, '--built');
		expect(r.status, r.stderr).toBe(0);
		expect(await readdir(ts.home)).not.toContain('built');
		// macOS 의 자동 갱신은 내리기 전에 이렇게 보고 나서 허브가 쓰이는지 다시 묻는다. 표시 없는 요청이 섞이면 쓰는 중으로 보인다
		await unlink(join(ts.home, 'asked'));
		expect(install(hub, '--built', '--check').status).toBe(0);
		const asked = (await readFile(join(ts.home, 'asked'), 'utf8')).trim().split('\n');
		expect(asked).toHaveLength(2);
		expect(asked.filter((line) => !line.includes('-H x-hub-check: 1'))).toEqual([]);
		// 도는 자동 갱신의 잠금은 다른 설치가 치우지 않는다. 그 갱신이 부른 설치만 그 안에서 돌고, 끝나도 풀지 않는다
		const updater = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', 'auto-update.mjs'], { stdio: 'ignore' });
		onTestFinished(() => { updater.kill(); });
		const lock = join(state, '.lock');
		await symlink(String(updater.pid), lock);
		expect(install(hub, '--built').stderr).toContain('같은 이름의 설치나 걷기, 업데이트가 돌고 있다');
		env.HUB_LOCK_OWNER = String(updater.pid);
		expect(install(hub, '--built').status).toBe(0);
		expect(await readlink(lock)).toBe(String(updater.pid));
		await rm(join(hub, 'build'), { recursive: true });
		await rm(join(ts.home, 'stopped'), { force: true });
		const missing = install(hub, '--built');
		expect(missing.status).toBe(1);
		expect(missing.stderr).toContain('빌드 산출물이 없다');
		expect(await readdir(ts.home)).not.toContain('stopped');
	});

	// 가짜 명령이 아니라 이 기기의 netstat·lsof 나 ss 가 실제로 내는 글을 읽는다. CI 는 Linux 다
	it.skipIf(process.platform !== 'darwin' && process.platform !== 'linux')('실제 명령으로 그 포트를 듣는 주소와 프로세스를 읽는다', async () => {
		const platform = process.platform === 'darwin' ? 'macos' : 'linux';
		const server = createServer();
		cleanups.push(() => server.close());
		const read = async (host: string): Promise<{ port: number; addresses: string[]; pids: string[] }> => {
			await new Promise<void>((done, failed) => server.once('error', failed).listen(0, host, done));
			const { port } = server.address() as AddressInfo;
			const script = '. "$1/platform.sh"; listening_addresses "$2"; echo --; listening_pids "$2"';
			const r = spawnSync('bash', ['-euc', script, 'bash', join(HUB, 'ops', platform), String(port)], { encoding: 'utf8' });
			expect(r.status, r.stderr).toBe(0);
			const [addresses = '', pids = ''] = r.stdout.split('--\n');
			await new Promise((done) => server.close(done));
			return { port, addresses: addresses.trim().split('\n'), pids: pids.trim().split('\n') };
		};
		expect(await read('127.0.0.1')).toMatchObject({ addresses: ['127.0.0.1'], pids: [String(process.pid)] });
		// 발표용 Mac 의 방화벽이 허락을 묻지 않게, 모든 주소에서 듣는 것은 Linux 에서만 본다
		if (platform === 'linux') {
			expect((await read('0.0.0.0')).addresses).toEqual(['0.0.0.0']);
			expect((await read('::')).addresses).toEqual(['*']);
		}
	});

	it('install.sh 는 같은 이름을 다른 포트로 다시 설치하지 않는다', async () => {
		const ts = await fakeTailscale({});
		await writeRecord('macos', ts.home, { port: 18001, httpsPort: 18003, serveOwned: true });
		const r = runScript('install.sh', ['--name', 'probe', '--port', '18001', '--https-port', '18002', '--dry-run'], {
			HOME: ts.home,
			HUB_TAILSCALE: ts.bin
		});
		expect(r.status).toBe(1);
		expect(r.stderr).toContain('--port 18001 --https-port 18003 로 설치돼 있다');
		expect(await ts.calls()).toEqual([]);
	});

	it('macOS 의 install.sh 는 --auto-update 를 받지 않고 까닭을 말한다', async () => {
		const { ts, checkout, install } = await installation();
		const r = install(await checkout('hub'), '--auto-update');
		expect(r.status).toBe(1);
		expect(r.stderr).toContain('발표하는 기기에서 돌아');
		expect(await readdir(ts.home)).toEqual([]);
	});

	it('자동 갱신이 켜진 허브의 마지막 업데이트 결과만 다시 설치한 뒤에도 남긴다', async () => {
		const { ts, state, checkout, install } = await installation();
		const hub = await checkout('hub');
		const result = join(state, 'data/update.json');
		const updater = join(ts.home, 'Library/LaunchAgents/dev.presentation-hub-update.plist');
		const reinstalled = async (script: string | null): Promise<boolean> => {
			await writeFile(result, '{}');
			if (script !== null) {
				await mkdir(dirname(updater), { recursive: true });
				await writeFile(updater, script);
			}
			const r = install(hub);
			expect(r.status, r.stderr).toBe(0);
			return existsSync(result);
		};
		expect(install(hub).status).toBe(0);
		await mkdir(dirname(result), { recursive: true });
		expect(await reinstalled(null)).toBe(false);
		// 다른 체크아웃의 자동 갱신은 이 허브를 올리지 않으므로, 남기면 하루 뒤부터 확인이 멈췄다고 보인다
		expect(await reinstalled(join(ts.home, 'elsewhere/ops/macos/auto-update.mjs'))).toBe(false);
		expect(await reinstalled(join(hub, 'ops/macos/auto-update.mjs'))).toBe(true);
	});

	it('install.sh 는 Node 판이 .node-version 과 다르면 멈춘다', async () => {
		const ts = await fakeTailscale({});
		const node = join(dirname(ts.bin), 'node');
		await writeFile(node, '#!/bin/sh\necho v20.0.0\n');
		await chmod(node, 0o755);
		const want = (await readFile(join(HUB, '.node-version'), 'utf8')).trim();
		const r = runScript('install.sh', ['--name', 'probe', '--port', '18001', '--https-port', '18002', '--dry-run'], {
			HOME: ts.home,
			HUB_TAILSCALE: ts.bin,
			HUB_NODE: node
		});
		expect(r.status).toBe(1);
		expect(r.stderr).toContain(`Node 판이 다르다: ${node} 는 v20.0.0, 체크아웃의 .node-version 은 v${want} 다`);
		// 판을 확인하기 전에는 Serve 도 읽지 않는다
		expect(await ts.calls()).toEqual([]);
	});

	it('이름과 포트가 틀리면 아무것도 읽거나 바꾸지 않고 멈춘다', async () => {
		const ts = await fakeTailscale({});
		for (const args of [
			['--name', 'Live', '--port', '18001', '--https-port', '18002'],
			['--name', '../x', '--port', '18001', '--https-port', '18002'],
			['--name', 'live', '--port', '0', '--https-port', '18002'],
			['--name', 'live', '--port', '18001', '--https-port', '443x'],
			// 0 으로 시작하면 Serve 상태의 키("18002")와 어긋나고 설치 기록의 JSON 이 깨진다
			['--name', 'live', '--port', '18001', '--https-port', '018002'],
			['--name', 'live', '--port', '0018001', '--https-port', '18002']
		]) {
			const r = runScript('install.sh', [...args, '--dry-run'], { HOME: ts.home, HUB_TAILSCALE: ts.bin });
			expect(r.status, args.join(' ')).toBe(1);
		}
		expect(await ts.calls()).toEqual([]);
	});

	it('uninstall.sh 는 설치가 만든 항목이 지금도 이 서비스로 이어질 때만 그 항목 하나를 걷는다', async () => {
		const record = (home: string, serveOwned = true): Promise<void> => writeRecord('macos', home, { port: 18001, httpsPort: 18002, serveOwned });
		const ours = await fakeTailscale(serving(18002, 'http://127.0.0.1:18001'));
		await record(ours.home);
		const removed = runScript('uninstall.sh', ['--name', 'probe', '--dry-run'], { HOME: ours.home, HUB_TAILSCALE: ours.bin });
		expect(removed.status, removed.stderr).toBe(0);
		expect(removed.stdout).toContain(`would: ${ours.bin} serve --https=18002 off`);
		expect(removed.stdout).toMatch(/would: launchctl bootout gui\/\d+\/dev\.presentation-hub\.probe/);

		const other = await fakeTailscale(serving(18002, 'http://127.0.0.1:3000'));
		await record(other.home);
		const kept = runScript('uninstall.sh', ['--name', 'probe', '--dry-run'], { HOME: other.home, HUB_TAILSCALE: other.bin });
		expect(kept.status, kept.stderr).toBe(0);
		expect(kept.stdout).toMatch(/HTTPS 포트 18002 는 이 서비스의 대상이 아니라 그대로 둔다/);
		expect(kept.stdout).not.toMatch(/serve --https=18002 off/);

		// 설치 전부터 있던 같은 대상의 항목(설치가 만들지 않은 것)은 걷지 않는다
		const manual = await fakeTailscale(serving(18002, 'http://127.0.0.1:18001'));
		await record(manual.home, false);
		const left = runScript('uninstall.sh', ['--name', 'probe', '--dry-run'], { HOME: manual.home, HUB_TAILSCALE: manual.bin });
		expect(left.status, left.stderr).toBe(0);
		expect(left.stdout).toMatch(/설치가 만든 항목이 아니라 그대로 둔다/);
		expect(left.stdout).not.toMatch(/serve --https=18002 off/);

		// 이전 판의 기록(serveOwned 가 없다)이면 누가 만들었는지 모르므로 걷지 않는다
		const legacy = await fakeTailscale(serving(18002, 'http://127.0.0.1:18001'));
		const legacyState = stateDir('macos', legacy.home);
		await mkdir(legacyState, { recursive: true });
		await writeFile(join(legacyState, 'service.json'), '{"name":"probe","port":18001,"httpsPort":18002}\n');
		const unknown = runScript('uninstall.sh', ['--name', 'probe', '--dry-run'], { HOME: legacy.home, HUB_TAILSCALE: legacy.bin });
		expect(unknown.status, unknown.stderr).toBe(0);
		expect(unknown.stdout).toMatch(/serveOwned 가 없어/);
		expect(unknown.stdout).not.toMatch(/^would: .*serve --https=18002 off/m);

		// Serve 상태를 읽지 못하면 걷지 않고 멈춘다
		const broken = await fakeTailscale(STATUS_FAILS);
		await record(broken.home);
		const unread = runScript('uninstall.sh', ['--name', 'probe', '--dry-run'], { HOME: broken.home, HUB_TAILSCALE: broken.bin });
		expect(unread.status).toBe(1);
		expect(unread.stdout).not.toMatch(/off|bootout/);
	});

	it('uninstall.sh 는 같은 이름의 설치가 잠금을 쥐고 있으면 아무것도 바꾸지 않고 멈춘다', async () => {
		// 첫 설치는 상태 폴더와 잠금을 함께 만든다. 기록이 아직 없어도 걷기가 끼어들지 않아야 한다
		const ts = await fakeTailscale(serving(18002, 'http://127.0.0.1:18001'));
		const state = stateDir('macos', ts.home);
		await mkdir(join(state, '.lock'), { recursive: true });
		const r = runScript('uninstall.sh', ['--name', 'probe'], { HOME: ts.home, HUB_TAILSCALE: ts.bin });
		expect(r.status).toBe(1);
		expect(r.stdout + r.stderr).toMatch(/같은 이름의 설치나 걷기, 업데이트가 돌고 있다/);
		expect(await readdir(state)).toEqual(['.lock']);
		expect(await ts.calls()).toEqual([]);
	});
});

/** 프로세스에 신호 0 을 보낼 수 있으면 살아 있다 */
const alive = (pid: number): boolean => {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
};

/** check 가 참이 될 때까지 기다린다. 45 초 안에 되지 않으면 what 을 적어 실패한다 */
async function until(check: () => Promise<boolean>, what: string): Promise<void> {
	const deadline = Date.now() + 45_000;
	while (!(await check())) {
		if (Date.now() > deadline) throw new Error(`기다리던 일이 일어나지 않았다: ${what}`);
		await delay(20);
	}
}

/** 세대 manifest 가 가리키는 파일 이름(세대 폴더 기준)을 모두 모은다 */
const referencedFiles = (value: unknown): string[] => {
	if (typeof value === 'string') return /\.(js|css|html)$/.test(value) ? [value] : [];
	if (Array.isArray(value)) return value.flatMap(referencedFiles);
	if (typeof value === 'object' && value !== null) return Object.values(value).flatMap(referencedFiles);
	return [];
};

describe('서비스의 강제 종료와 남은 빌더', () => {
	// 미룬 항목 210. 서버를 SIGKILL 로 끝내면 제 그룹에서 돌던 빌더는 남는다. 서비스가 다시 떠서 같은 세대를 빌드하면
	// 남은 빌더와 겹친다. 시험이 쥐는 빌더로 두 빌드를 막아 두었다가 함께 풀어, 같은 세대를 같은 때에 만들게 한다
	it('서버를 SIGKILL 로 끝내고 다시 띄워도, 남은 빌더와 겹쳐 만든 세대가 깨지지 않는다', { timeout: 240_000 }, async () => {
		const content = await copyFixtureContent();
		cleanups.push(content.cleanup);
		const cache = await tempDir('ph-ops-cache-');
		cleanups.push(cache.cleanup);
		const barrier = await builderBarrier();
		cleanups.push(barrier.cleanup);
		await barrier.hold();
		const held = { content: content.root, cacheDir: cache.dir, nodeArgs: ['--import', SWAP_BUILDER], env: { PH_TEST_BUILDER: barrier.builderJs } };
		const startPids = async (): Promise<number[]> =>
			(await readFile(join(dirname(barrier.builderJs), 'starts'), 'utf8')).split('\n').filter((l) => l !== '').map(Number);

		const first = await startHub(held);
		cleanups.push(first.close);
		await barrier.started(1);
		const [orphan = 0] = await startPids();
		cleanups.push(() => alive(orphan) && process.kill(orphan, 'SIGKILL'));
		process.kill(first.pid, 'SIGKILL');
		await first.close();
		// 서버는 끝났고 그 빌더는 남았다
		expect(alive(first.pid)).toBe(false);
		expect(alive(orphan)).toBe(true);

		const second = await startHub(held);
		cleanups.push(second.close);
		await barrier.started(2);
		// 두 빌더가 모두 캐시를 놓치고 세대를 다 쓴 뒤, 세대를 내기 직전에 멈추게 한다. 남은 빌더가 먼저 내고,
		// 다시 뜬 서버의 빌더는 이미 있는 세대와 부딪힌다. 그 빌더가 이미 있는 세대를 써야 서버가 세대를 그린다
		await barrier.holdPublish();
		await barrier.release(1);
		await barrier.release(2);
		const waiting = await barrier.publishing(2);
		expect(waiting.toSorted()).toEqual((await startPids()).toSorted());
		const generations = join(cache.dir, 'generations');
		await barrier.publish(orphan);
		await until(async () => (await readdir(generations)).some((entry) => !entry.startsWith('.')), '남은 빌더가 세대를 냄');
		await barrier.openPublish();
		// 테마 화면은 첫 빌드를 기다리고, 그 뒤의 덱 화면은 서버가 쓰는 세대를 싣는다
		expect((await fetch(`${second.url}/themes`)).status).toBe(200);
		const screen = await fetch(`${second.url}/decks`);
		expect(screen.status).toBe(200);
		const screenText = await screen.text();
		await until(async () => !alive(orphan), '남은 빌더가 끝남');
		await second.close();

		// 캐시에는 세대 하나만 있고, 쓰다 만 임시 폴더가 남지 않았다
		const entries = await readdir(generations);
		expect(entries).toHaveLength(1);
		const [id = ''] = entries;
		const manifest: unknown = JSON.parse(await readFile(join(generations, id, 'manifest.json'), 'utf8'));
		expect(manifest).toMatchObject({ id });
		// 다시 뜬 서버는 그 세대를 그렸다. 빌드에 실패했으면 이 값이 비어 있다
		expect(screenText).toContain(`data-generation="${id}"`);
		const files = referencedFiles(manifest);
		expect(files.length).toBeGreaterThan(0);

		// 새로 띄운 서버가 그 세대를 다시 쓰고, 세대의 파일을 모두 내준다
		const third = await startHub({ content: content.root, cacheDir: cache.dir });
		cleanups.push(third.close);
		const again = await fetch(`${third.url}/themes`);
		expect(await again.text()).toContain(id);
		for (const file of ['manifest.json', ...files]) {
			const res = await fetch(`${third.url}/g/${id}/${file}`);
			expect(res.status, file).toBe(200);
			expect(Buffer.from(await res.arrayBuffer()).equals(await readFile(join(generations, id, file))), file).toBe(true);
		}
		expect(await readdir(generations)).toEqual([id]);
	});
});
