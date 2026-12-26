/**
 * Git을 띄우는 한 곳. Linux에서는 프로세스를 띄울 때 부모의 메모리 표를 복사하느라 서버가 클수록 오래 멈춘다(700MB에서 35ms). 저장 하나가
 * Git을 200번쯤 부르므로, 서버는 작은 자식 하나를 먼저 띄우고 그 자식이 대신 Git을 띄우게 한다. 어느 쪽이든 답과 실패의 꼴은 execFile과 같다.
 */
import { execFile, spawn, type ChildProcess } from 'node:child_process';

export type GitRun = { cwd?: string; env: NodeJS.ProcessEnv; timeout?: number; maxBuffer?: number; input?: Uint8Array | string };
export type GitOutput = { stdout: Buffer; stderr: Buffer };

/** 자식이 끝나기 전에 임시 인덱스의 소유권을 놓지 않도록 입력 실패도 자식이 끝난 뒤에 알린다. */
function direct(args: readonly string[], { input, ...options }: GitRun): Promise<GitOutput> {
	return new Promise((resolve, reject) => {
		let inputFailure: Error | undefined;
		const child = execFile('git', [...args], { ...options, encoding: 'buffer' }, (error, stdout, stderr) => {
			const failure = error ?? inputFailure;
			if (failure) reject(Object.assign(failure, { stdout, stderr }));
			else resolve({ stdout, stderr });
		});
		child.stdin?.on('error', (error) => { inputFailure = error; });
		// 길이가 0인 입력도 쓰면 먼저 끝난 자식 때문에 EPIPE가 난다.
		child.stdin?.end(input?.length ? input : undefined);
	});
}

/** 자식이 도는 글. 허브의 코드를 부르지 않아 묶은 파일이 따로 필요 없다. 부모가 끝나면 연결이 끊겨 함께 끝난다. */
const HELPER = `
const { execFile } = require('node:child_process');
process.on('message', ({ id, args, input, options }) => {
	let inputFailure;
	const child = execFile('git', args, { ...options, encoding: 'buffer' }, (error, stdout, stderr) => {
		const failure = error ?? inputFailure;
		process.send({ id, stdout, stderr, failure: failure && {
			message: failure.message, code: failure.code, killed: failure.killed, signal: failure.signal, cmd: failure.cmd, syscall: failure.syscall
		} });
	});
	child.stdin?.on('error', (error) => { inputFailure = error; });
	child.stdin?.end(input?.length ? input : undefined);
});
process.on('disconnect', () => process.exit());
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => {});
`;

/** 주고받은 바이트가 쌓여 이 자식이 커지면 띄우는 값도 다시 는다. 힙을 작게 묶어 자주 비우게 한다. */
const SMALL = ['--max-semi-space-size=1', '--max-old-space-size=32'];

type Answer = GitOutput & { id: number; failure?: { message: string } };
type Waiting = { resolve(output: GitOutput): void; reject(error: Error): void };

const isAnswer = (raw: unknown): raw is Answer =>
	typeof raw === 'object' && raw !== null && 'id' in raw && 'stdout' in raw && 'stderr' in raw;

/** 자식 하나에 여러 Git을 함께 맡긴다. 자식이 죽으면 맡긴 것은 실패로 답하고 다음 부름에 새로 띄운다. */
function openHelper(): (args: readonly string[], options: GitRun) => Promise<GitOutput> {
	const waiting = new Map<number, Waiting>();
	let helper: ChildProcess | undefined;
	let next = 0;

	const start = (): ChildProcess => {
		const child = spawn(process.execPath, [...SMALL, '-e', HELPER], {
			stdio: ['ignore', 'ignore', 'ignore', 'ipc'], serialization: 'advanced', env: { PATH: process.env.PATH }
		});
		const lost = (): void => {
			if (helper !== child) return;
			helper = undefined;
			const left = [...waiting.values()];
			waiting.clear();
			for (const { reject } of left) reject(new Error('Git을 띄우는 프로세스가 끝났습니다.'));
		};
		child.on('error', lost);
		child.on('exit', lost);
		child.on('disconnect', lost);
		child.on('message', (raw: unknown) => {
			if (!isAnswer(raw)) return;
			const row = waiting.get(raw.id);
			waiting.delete(raw.id);
			if (!waiting.size) child.channel?.unref();
			// 구조화된 복사는 Buffer를 Uint8Array로 바꾼다.
			const output = { stdout: Buffer.from(raw.stdout), stderr: Buffer.from(raw.stderr) };
			if (raw.failure) row?.reject(Object.assign(new Error(raw.failure.message), raw.failure, output));
			else row?.resolve(output);
		});
		// 맡긴 것이 없을 때는 이 자식 때문에 서버가 남아 있지 않는다.
		child.unref();
		child.channel?.unref();
		return child;
	};

	return (args, { input, ...options }) => new Promise((resolve, reject) => {
		const child = helper ??= start();
		const id = ++next;
		waiting.set(id, { resolve, reject });
		child.channel?.ref();
		child.send({ id, args, input, options }, (error) => {
			if (error && waiting.delete(id)) reject(error);
		});
	});
}

let run = direct;

/** 서버가 뜰 때 한 번 부른다. 빌드하는 동안에는 맡기지 않는다. 다른 운영체제에서는 띄우는 값이 서버의 크기에 따르지 않아 그대로 둔다. */
export function delegateGit(building: boolean, platform: NodeJS.Platform = process.platform): void {
	if (!building && platform === 'linux' && run === direct) run = openHelper();
}

export const runGit = (args: readonly string[], options: GitRun): Promise<GitOutput> => run(args, options);
