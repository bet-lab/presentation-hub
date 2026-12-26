import { spawnSync } from 'node:child_process';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { onTestFinished } from 'vitest';
import { HUB, tempDir } from './build.ts';

// ops 의 설치·걷기 스크립트를 서비스 관리자와 Tailscale 없이 돌리는 도구. 빈 홈과 가짜 시스템 명령을 쓴다

/** 서비스 스크립트를 둔 폴더의 이름 */
export type OpsPlatform = 'macos' | 'linux';

/** 서비스 probe 의 상태 폴더. 홈 기준이다 */
const STATE: Record<OpsPlatform, string> = {
	macos: 'Library/Application Support/presentation-hub/probe',
	linux: '.local/state/presentation-hub/probe'
};

/** fakeTailscale 에 상태 대신 주면 serve status --json 이 아무것도 내지 않고 1 로 끝난다 */
export const STATUS_FAILS = Symbol('serve status fails');

/** serve 로 HTTPS 포트에 대상을 잇거나(--bg) 끊은(off) 것을 상태 파일에 적는 Node 프로그램 */
const APPLY = `
const { readFileSync, writeFileSync } = require('node:fs');
const [file, ...args] = process.argv.slice(2);
const status = JSON.parse(readFileSync(file, 'utf8'));
const port = /--https=(\\d+)/.exec(args.join(' '))[1];
const [tcp, web] = [{ ...status.TCP }, { ...status.Web }];
delete tcp[port];
delete web['hub.example.test:' + port];
if (args.at(-1) !== 'off') {
	tcp[port] = { HTTPS: true };
	web['hub.example.test:' + port] = { Handlers: { '/': { Proxy: args.at(-1) } } };
}
writeFileSync(file, JSON.stringify({ ...status, TCP: tcp, Web: web }));
`;

/** 가짜 tailscale. serve status --json 에는 status 를 내고, 항목을 더하거나 걷으면 바꾼다. 받은 인자를 calls 에 한 줄씩 적는다 */
export async function fakeTailscale(status: unknown): Promise<{ bin: string; home: string; calls(): Promise<string[]> }> {
	const tmp = await tempDir('ph-ops-');
	onTestFinished(tmp.cleanup);
	const bin = join(tmp.dir, 'tailscale');
	if (status !== STATUS_FAILS) await writeFile(join(tmp.dir, 'status.json'), JSON.stringify(status));
	await writeFile(join(tmp.dir, 'apply.cjs'), APPLY);
	await writeFile(
		bin,
		[
			'#!/bin/sh',
			'if [ -n "${HUB_WRITER_HOOK_PROOF-}" ]; then echo inherited >> "$HOME/exposed"; fi',
			'here=$(dirname "$0")',
			'if [ "$1 $2" = "status --json" ]; then echo \'{"Self":{"DNSName":"hub.example.test."}}\'; exit 0; fi',
			'printf \'%s\\n\' "$*" >> "$here/calls"',
			status === STATUS_FAILS
				? 'if [ "$1 $2 $3" = "serve status --json" ]; then echo "no daemon" >&2; exit 1; fi'
				: `case "$1 $2" in
"serve status") cat "$here/status.json" ;;
"serve --"*) [ ! -f "$HOME/serve-denied" ] || exit 1; '${process.execPath}' "$here/apply.cjs" "$here/status.json" "$@" ;;
esac`,
			''
		].join('\n')
	);
	await chmod(bin, 0o755);
	const home = join(tmp.dir, 'home');
	await mkdir(home);
	const calls = async (): Promise<string[]> =>
		(await readFile(join(tmp.dir, 'calls'), 'utf8').catch(() => '')).split('\n').filter((line) => line !== '');
	return { bin, home, calls };
}

export type Run = { status: number | null; stdout: string; stderr: string };

/** 그 운영체제 폴더의 스크립트를 돌린다. env 는 지금 환경에 덧씌운다 */
export function runScript(platform: OpsPlatform, script: string, args: string[], env: Record<string, string>): Run {
	const r = spawnSync('bash', [join(HUB, 'ops', platform, script), ...args], {
		encoding: 'utf8', env: { ...process.env, HUB_WRITER_HOOK_PROOF: undefined, ...env }, timeout: 60_000
	});
	return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

/** 서비스 probe 의 상태 폴더 */
export const stateDir = (platform: OpsPlatform, home: string): string => join(home, STATE[platform]);

/** 설치 스크립트가 상태 폴더에 남기는 설치 기록을 쓴다(이름 probe) */
export async function writeRecord(
	platform: OpsPlatform, home: string, values: { port: number; httpsPort: number; serveOwned: boolean }
): Promise<void> {
	const state = stateDir(platform, home);
	await mkdir(state, { recursive: true });
	await writeFile(join(state, 'service.json'), `${JSON.stringify({ name: 'probe', ...values })}\n`);
}

/** 이 허브 하나가 HTTPS 포트에서 대상 하나로 이어진 Serve 상태 */
export const serving = (httpsPort: number, target: string): unknown => ({
	TCP: { [String(httpsPort)]: { HTTPS: true } },
	Web: { [`hub.example.test:${httpsPort}`]: { Handlers: { '/': { Proxy: target } } } }
});

/** 가짜 시스템 명령을 bin 폴더에 쓴다. 훅 진단값을 물려받은 명령이 있으면 홈의 exposed 에 적는다 */
export async function fakeCommands(bin: string, commands: Record<string, string>): Promise<void> {
	const check = 'if [ -n "${HUB_WRITER_HOOK_PROOF-}" ]; then echo inherited >> "$HOME/exposed"; fi';
	for (const [name, body] of Object.entries(commands)) {
		await writeFile(join(bin, name), `#!/bin/sh\n${check}\n${body}\n`, { mode: 0o755 });
	}
}

/** 이미 빌드해 둔 것처럼 보이는 허브 체크아웃을 parent 안에 만든다 */
export async function fakeCheckout(parent: string, name: string): Promise<string> {
	const root = join(parent, name);
	await mkdir(join(root, 'examples/content'), { recursive: true });
	await mkdir(join(root, 'build'));
	await writeFile(join(root, 'build/index.js'), '');
	await writeFile(join(root, '.node-version'), process.versions.node);
	return root;
}

/** 가짜 명령을 먼저 찾는 환경 */
export const fakeEnv = (ts: { bin: string; home: string }): Record<string, string> => {
	const bin = dirname(ts.bin);
	return {
		HOME: ts.home, PATH: bin + ':' + process.env.PATH, HUB_NODE: process.execPath, HUB_PNPM: join(bin, 'pnpm'), HUB_TAILSCALE: ts.bin
	};
};
