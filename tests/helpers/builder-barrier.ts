import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BUILDER, tempDir } from './build.ts';

// 시험이 쥐는 빌더. 빌더 프로세스가 요청을 다 읽으면 시작을 한 줄 적고, 막혀 있으면 시험이 풀어 줄 때까지 기다린 뒤
// 진짜 빌더(build/builder.js)에 요청을 넘긴다. 진짜 빌더는 같은 프로세스 그룹에서 돌고, 쥐는 빌더가 그 표준 출력과 오류를
// 그대로 옮긴다. 옮기다 받는 쪽이 사라져도(서버가 끝나도) 진짜 빌더는 끝까지 돈다. 서버를 끝낸 뒤에도 남은 빌더가 세대를
// 내는 경우를 시험이 일으키기 위해서다(실제로 남은 빌더는 닫힌 파이프에 처음 쓸 때 끝날 수도 있다).
// 그래서 시험은 시계 대신 빌드가 몇 번 시작했는지를 세고, 빌드가 도는 동안의 일을 차례대로 일으킨다.
// 진짜 빌더가 세대를 내기(임시 폴더 .tmp-* 를 세대 폴더로 이름 바꾸기) 직전에도 막을 수 있다(holdPublish). 겹친 빌드가
// 모두 캐시를 놓치고 세대를 다 쓴 뒤에 함께 내게 해, 같은 세대를 겹쳐 내는 차례를 시험이 정한다.

export type BuilderBarrier = {
	/** createGenerations 에 넘길 빌더 */
	builderJs: string;
	/** 지금까지 시작한 빌드의 수 */
	starts(): Promise<number>;
	/** n 번째 빌드가 시작할 때까지 기다린다 */
	started(n: number): Promise<void>;
	/** 이제부터 시작하는 빌드는 풀어 줄 때까지 진짜 빌더를 띄우지 않는다 */
	hold(): Promise<void>;
	/** n 번째 빌드를 풀어 준다 */
	release(n: number): Promise<void>;
	/** 막지 않는다. 기다리는 빌드도 모두 풀린다 */
	open(): Promise<void>;
	/** 이제부터 진짜 빌더는 세대를 내기 직전에 멈춘다 */
	holdPublish(): Promise<void>;
	/** n 개의 진짜 빌더가 세대를 내기 직전에 멈출 때까지 기다린다. 멈춘 차례대로 그 빌더를 띄운 쥐는 빌더의 pid 를 돌려준다 */
	publishing(n: number): Promise<number[]>;
	/** 쥐는 빌더 pid 가 띄운 진짜 빌더 하나가 세대를 내게 한다 */
	publish(pid: number): Promise<void>;
	/** 세대를 내기 직전에 멈춘 빌더를 모두 푼다 */
	openPublish(): Promise<void>;
	cleanup(): Promise<void>;
};

const WAIT_MS = 45_000;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

// 진짜 빌더에 --import 로 거는 훅. fs/promises 의 rename 을 감싸, .tmp-* 를 옮기기 전에 publish-hold 가 있으면
// publish-waits 에 그 빌더를 띄운 쥐는 빌더의 pid 를 한 줄 적고, publish-hold 가 사라지거나 publish-<그 pid> 가 생길 때까지
// 기다린다. 빌더는 node:fs/promises 의 rename 을 이름으로
// 가져오므로 syncBuiltinESMExports 로 바꾼 값을 ESM 쪽에도 알린다
const publishHook = (ctl: string): string =>
	[
		"import fs from 'node:fs';",
		"import { syncBuiltinESMExports } from 'node:module';",
		"import { basename, join } from 'node:path';",
		`const ctl = ${JSON.stringify(ctl)};`,
		'const rename = fs.promises.rename;',
		'fs.promises.rename = async (from, to) => {',
		"	if (basename(String(from)).startsWith('.tmp-') && fs.existsSync(join(ctl, 'publish-hold'))) {",
		"\t\tfs.appendFileSync(join(ctl, 'publish-waits'), `${process.ppid}\\n`);",
		"\t\tconst go = join(ctl, `publish-${process.ppid}`);",
		"\t\twhile (fs.existsSync(join(ctl, 'publish-hold')) && !fs.existsSync(go)) await new Promise((resolve) => setTimeout(resolve, 10));",
		'	}',
		'	return rename(from, to);',
		'};',
		'syncBuiltinESMExports();',
		''
	].join('\n');

const wrapper = (ctl: string, hook: string): string =>
	[
		"import { spawn } from 'node:child_process';",
		"import { appendFileSync, existsSync, readFileSync } from 'node:fs';",
		"import { join } from 'node:path';",
		`const ctl = ${JSON.stringify(ctl)};`,
		`const real = ${JSON.stringify(BUILDER)};`,
		'const chunks = [];',
		"process.stdin.on('data', (chunk) => chunks.push(chunk));",
		"process.stdin.on('end', async () => {",
		"\tif (JSON.parse(Buffer.concat(chunks).toString()).isolatedInstall) appendFileSync(join(ctl, 'isolated'), `${process.pid}\\n`);",
		"\tappendFileSync(join(ctl, 'starts'), `${process.pid}\\n`);",
		"\tconst n = readFileSync(join(ctl, 'starts'), 'utf8').split('\\n').indexOf(String(process.pid)) + 1;",
		"\twhile (existsSync(join(ctl, 'hold')) && !existsSync(join(ctl, `release-${n}`))) {",
		'\t\tawait new Promise((resolve) => setTimeout(resolve, 10));',
		'\t}',
		`\tconst child = spawn(process.execPath, ['--import', ${JSON.stringify(hook)}, real], { stdio: ['pipe', 'pipe', 'pipe'] });`,
		// 받는 쪽이 사라지면(pipe 가 끊기면) 남은 출력은 읽어 버려, 진짜 빌더가 쓰다 막히지 않게 한다
		'\tfor (const [from, to] of [[child.stdout, process.stdout], [child.stderr, process.stderr]]) {',
		"\t\tto.on('error', () => { from.unpipe(to); from.resume(); });",
		'\t\tfrom.pipe(to);',
		'\t}',
		"\tchild.on('error', (error) => { process.stderr.write(`${error}\\n`); process.exitCode = 1; });",
		"\tchild.stdin.on('error', () => undefined);",
		'\tchild.stdin.end(Buffer.concat(chunks));',
		// process.exit 는 아직 쓰지 못한 출력을 자를 수 있다. 종료 코드만 정하고 출력이 다 나간 뒤 스스로 끝나게 둔다
		"\tchild.on('close', (code) => { process.exitCode = code ?? 1; });",
		'});',
		''
	].join('\n');

export async function builderBarrier(): Promise<BuilderBarrier> {
	const tmp = await tempDir('ph-barrier-');
	const ctl = tmp.dir;
	const builderJs = join(ctl, 'builder.mjs');
	const hookJs = join(ctl, 'publish-hook.mjs');
	try {
		await writeFile(hookJs, publishHook(ctl));
		await writeFile(builderJs, wrapper(ctl, pathToFileURL(hookJs).href));
	} catch (error) {
		await tmp.cleanup();
		throw error;
	}
	const starts = async (): Promise<number> => {
		const text = await readFile(join(ctl, 'starts'), 'utf8').catch(() => '');
		return text.split('\n').filter((line) => line !== '').length;
	};
	return {
		builderJs,
		starts,
		started: async (n) => {
			const deadline = Date.now() + WAIT_MS;
			while ((await starts()) < n) {
				if (Date.now() > deadline) throw new Error(`${n} 번째 빌드가 시작하지 않았다(시작 ${await starts()})`);
				await sleep(20);
			}
		},
		hold: () => writeFile(join(ctl, 'hold'), ''),
		release: (n) => writeFile(join(ctl, `release-${n}`), ''),
		open: () => rm(join(ctl, 'hold'), { force: true }),
		holdPublish: () => writeFile(join(ctl, 'publish-hold'), ''),
		publishing: async (n) => {
			const waits = async (): Promise<number[]> =>
				(await readFile(join(ctl, 'publish-waits'), 'utf8').catch(() => ''))
					.split('\n')
					.filter((line) => line !== '')
					.map(Number);
			const deadline = Date.now() + WAIT_MS;
			while ((await waits()).length < n) {
				if (Date.now() > deadline) throw new Error(`빌더 ${n} 개가 세대를 내기 직전에 이르지 않았다(${(await waits()).length})`);
				await sleep(20);
			}
			return waits();
		},
		publish: (pid) => writeFile(join(ctl, `publish-${pid}`), ''),
		openPublish: () => rm(join(ctl, 'publish-hold'), { force: true }),
		cleanup: tmp.cleanup
	};
}
