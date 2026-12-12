import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BUILDER, tempDir } from './build.ts';

// 시험이 쥐는 빌더. 빌더 프로세스가 요청을 다 읽으면 시작을 한 줄 적고, 막혀 있으면 시험이 풀어 줄 때까지 기다린 뒤
// 진짜 빌더(build/builder.js)에 요청을 넘긴다. 진짜 빌더는 같은 프로세스 그룹에서 돌고 답을 그대로 표준 출력에 쓴다.
// 그래서 시험은 시계 대신 빌드가 몇 번 시작했는지를 세고, 빌드가 도는 동안의 일을 차례대로 일으킨다.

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
	cleanup(): Promise<void>;
};

const WAIT_MS = 45_000;
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

const wrapper = (ctl: string): string =>
	[
		"import { spawn } from 'node:child_process';",
		"import { appendFileSync, existsSync, readFileSync } from 'node:fs';",
		"import { join } from 'node:path';",
		`const ctl = ${JSON.stringify(ctl)};`,
		`const real = ${JSON.stringify(BUILDER)};`,
		'const chunks = [];',
		"process.stdin.on('data', (chunk) => chunks.push(chunk));",
		"process.stdin.on('end', async () => {",
		"\tappendFileSync(join(ctl, 'starts'), `${process.pid}\\n`);",
		"\tconst n = readFileSync(join(ctl, 'starts'), 'utf8').split('\\n').filter((line) => line !== '').length;",
		"\twhile (existsSync(join(ctl, 'hold')) && !existsSync(join(ctl, `release-${n}`))) {",
		'\t\tawait new Promise((resolve) => setTimeout(resolve, 10));',
		'\t}',
		"\tconst child = spawn(process.execPath, [real], { stdio: ['pipe', 'inherit', 'inherit'] });",
		'\tchild.stdin.end(Buffer.concat(chunks));',
		"\tchild.on('exit', (code) => process.exit(code ?? 1));",
		'});',
		''
	].join('\n');

export async function builderBarrier(): Promise<BuilderBarrier> {
	const tmp = await tempDir('ph-barrier-');
	const ctl = tmp.dir;
	const builderJs = join(ctl, 'builder.mjs');
	try {
		await writeFile(builderJs, wrapper(ctl));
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
		cleanup: tmp.cleanup
	};
}
