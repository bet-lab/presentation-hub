import { spawn } from 'node:child_process';

// 자식 프로세스와 JSON 한 줄씩 주고받는다. 요청 한 줄을 쓰고, 자식이 표준 출력에 쓴 한 줄을 답으로 읽는다.
// 자식이 멈추거나 죽어도 부른 쪽은 던지지 않고 실패를 값으로 받는다. 자식의 표준 오류는 이 프로세스로 흘리지 않고
// 끝부분을 남겨 실패의 까닭에 싣는다. 띄운 자식이 있으면 결과는 그 자식이 끝난 뒤에 돌려준다.
export type ChildJsonResult = { ok: true; value: unknown } | { ok: false; message: string };

export type ChildJsonRequest = {
	command: string;
	args: string[];
	input: unknown;
	timeoutMs: number;
	cwd?: string;
	/** 멈추라는 신호가 오면 자식을 끝내고, 자식이 끝난 뒤 실패로 돌려준다 */
	signal?: AbortSignal;
	/**
	 * 자식을 제 프로세스 그룹에서 띄운다(POSIX). 자식이 어떻게 끝나든(정상, 실패, 신호, 끝내기) 그 그룹에 남은 프로세스
	 * (설치의 pnpm 등 자식이 띄운 것)를 끝내고, 그룹이 빈 뒤에 돌려준다. 윈도에서는 자식 하나만 끝낸다
	 */
	ownGroup?: boolean;
};

// 실패의 까닭에 싣는 자식 표준 오류의 끝부분
const STDERR_TAIL = 4000;
// 끝낸 그룹을 운영체제가 다 거두기를 기다리는 한도와 다시 보는 간격
const GROUP_GONE_MS = 5000;
const GROUP_POLL_MS = 10;

const isGone = (error: unknown): boolean => error instanceof Error && 'code' in error && error.code === 'ESRCH';
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** 그룹에 남은 프로세스를 끝낸다. 그룹이 이미 비었으면(ESRCH) 할 일이 없다. 끝낼 것이 있었으면 true */
const killGroup = (pid: number): boolean => {
	try {
		process.kill(-pid, 'SIGKILL');
		return true;
	} catch (error) {
		if (!isGone(error)) console.error('프로세스 그룹을 끝내지 못했다', error);
		return false;
	}
};

/** 그룹이 빌 때까지 기다린다. 신호를 보낼 수 없으면(ESRCH) 빈 것이다 */
const groupGone = async (pid: number): Promise<void> => {
	const deadline = Date.now() + GROUP_GONE_MS;
	for (;;) {
		try {
			process.kill(-pid, 0);
		} catch (error) {
			if (isGone(error)) return;
			console.error('프로세스 그룹이 비었는지 알 수 없다', error);
			return;
		}
		if (Date.now() > deadline) {
			console.error(`프로세스 그룹이 ${GROUP_GONE_MS}ms 안에 비지 않았다: ${pid}`);
			return;
		}
		killGroup(pid);
		await sleep(GROUP_POLL_MS);
	}
};

export function runJsonChild(req: ChildJsonRequest): Promise<ChildJsonResult> {
	return new Promise((resolve) => {
		let settled = false;
		let stderr = '';
		const settle = (result: ChildJsonResult): void => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			req.signal?.removeEventListener('abort', abort);
			resolve(result);
		};
		const fail = (message: string): void => {
			const tail = stderr.trim();
			settle({ ok: false, message: tail === '' ? message : `${message}\n자식의 표준 오류 끝부분:\n${tail}` });
		};

		// 그룹은 떼어 띄우되(detached) unref 하지 않는다. 자식이 끝날 때까지 기다리고 그 답을 읽는다
		const group = req.ownGroup === true && process.platform !== 'win32';
		const child = spawn(req.command, req.args, { cwd: req.cwd, stdio: ['pipe', 'pipe', 'pipe'], detached: group });
		const kill = (): void => {
			const pid = child.pid;
			// 그룹이 이미 없으면 자식 하나만 끝낸다
			if (group && pid !== undefined && killGroup(pid)) return;
			child.kill('SIGKILL');
		};
		// 자식이 끝나면(exit) 그룹에 남은 것을 끝내고 그룹이 비기를 기다린다. 돌려주는 일은 모두 이것이 끝난 뒤다
		let groupEnded: Promise<void> | null = null;
		const endGroup = async (): Promise<void> => {
			const pid = child.pid;
			if (!group || pid === undefined) return;
			killGroup(pid);
			await groupGone(pid);
		};

		// 멈춘 자식은 끝낸다. 까닭을 적어 두고, 자식이 끝났다는 알림(exit)이 오면 그 까닭으로 돌려준다.
		// 늦게 온 답은 버린다. 자식이 이미 끝났으면 끝낼 것이 없다
		let stopped: string | null = null;
		const stop = (reason: string): void => {
			if (stopped !== null || settled || groupEnded !== null) return;
			stopped = reason;
			kill();
		};
		const timer = setTimeout(() => stop(`제한 시간 ${req.timeoutMs}ms 를 넘겨 프로세스를 끝냈다`), req.timeoutMs);
		const abort = (): void => stop('멈추라는 신호를 받아 프로세스를 끝냈다');
		if (req.signal?.aborted === true) abort();
		else req.signal?.addEventListener('abort', abort, { once: true });
		child.on('exit', () => {
			groupEnded = endGroup();
			const reason = stopped;
			if (reason !== null) void groupEnded.then(() => fail(reason));
		});

		let stdout = '';
		child.stdout.setEncoding('utf8');
		child.stdout.on('data', (chunk: string) => {
			stdout += chunk;
		});
		child.stderr.setEncoding('utf8');
		child.stderr.on('data', (chunk: string) => {
			stderr = (stderr + chunk).slice(-STDERR_TAIL);
		});
		// 띄우지 못한 자식은 기다릴 것이 없다. 띄운 뒤의 오류(끝내지 못함 등)는 끝났다는 알림을 기다린다
		child.on('error', (error) => {
			if (child.pid === undefined) fail(`프로세스를 띄우지 못했다: ${error.message}`);
		});
		const finish = (code: number | null, signal: NodeJS.Signals | null): void => {
			if (stopped !== null) {
				fail(stopped);
				return;
			}
			if (code !== 0) {
				fail(`프로세스가 실패로 끝났다(종료 코드 ${code}, 신호 ${signal})`);
				return;
			}
			const lines = stdout.endsWith('\n') ? stdout.slice(0, -1).split('\n') : [stdout];
			if (lines.length !== 1 || lines[0] === '') {
				fail('프로세스의 표준 출력이 JSON 한 줄이 아니다');
				return;
			}
			try {
				settle({ ok: true, value: JSON.parse(lines[0] ?? '') });
			} catch {
				fail('프로세스의 표준 출력을 JSON 으로 읽지 못했다');
			}
		};
		// close 는 exit 뒤에 온다. 그룹이 빈 뒤에 답을 읽어 돌려준다
		child.on('close', (code, signal) => {
			void (groupEnded ?? Promise.resolve()).then(() => finish(code, signal));
		});

		// 자식이 요청을 읽기 전에 죽으면 쓰기가 EPIPE 로 실패한다. 그 실패는 close 가 알린다
		child.stdin.on('error', () => {});
		child.stdin.end(`${JSON.stringify(req.input)}\n`);
	});
}
