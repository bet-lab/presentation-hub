import { spawn } from 'node:child_process';
import { setPriority } from 'node:os';

// 자식 프로세스와 JSON 한 줄씩 주고받는다. 요청 한 줄을 쓰고, 자식이 표준 출력에 쓴 한 줄을 답으로 읽는다.
// 자식이 멈추거나 죽어도 부른 쪽은 던지지 않고 실패를 값으로 받는다. 자식의 표준 오류는 이 프로세스로 흘리지 않고
// 끝부분을 남겨 실패의 까닭에 싣는다. 띄운 자식이 있으면 결과는 그 자식이 끝난 뒤에 돌려준다.
// 제한 시간과 멈추라는 신호는 자식이 끝난 뒤에도 듣는다. 자식이 끝났어도 그 표준 출력을 다른 프로세스가 쥐고 있으면
// 출력이 닫히지 않으므로, 그때는 제한 시간이나 신호에서 돌려준다. 어느 쪽이든 제한 시간에 그룹의 기한을 더한 때까지는 돌려준다.

/** 기한 안에 비지 않은 자식의 프로세스 그룹 */
export type LingeringGroup = {
	/** 그룹의 id. 자식의 pid 다 */
	readonly pid: number;
	/**
	 * 그룹을 끝내기를 되풀이하며 빌 때까지 기다린다. 다시 보는 간격은 50ms 에서 두 배씩 늘어 2초에서 멈춘다.
	 * 비면 true, signal 이 와서 그만두면 false 다
	 */
	gone(signal?: AbortSignal): Promise<boolean>;
};

export type ChildJsonResult =
	| { ok: true; value: unknown }
	| {
			ok: false;
			message: string;
			timedOut?: true;
			/** 그룹의 기한 안에 비지 않은 그룹. 그 밖의 실패는 null 이다 */
			lingering: LingeringGroup | null;
	  };

export type ChildJsonRequest = {
	command: string;
	args: string[];
	input: unknown;
	timeoutMs: number;
	priority?: number;
	cwd?: string;
	/** 자식의 환경 변수. 없으면 이 프로세스의 것을 물려준다 */
	env?: NodeJS.ProcessEnv;
	/** 답이 JSON 이 아니라 사람이 읽는 글인 명령이다. 표준 출력을 읽은 그대로 value 에 싣는다 */
	text?: true;
	/** 멈추라는 신호가 오면 자식을 끝내고 실패로 돌려준다 */
	signal?: AbortSignal;
	/**
	 * 자식을 제 프로세스 그룹에서 띄운다(POSIX). 자식이 어떻게 끝나든(정상, 실패, 신호, 끝내기) 그 그룹에 남은 프로세스
	 * (설치의 pnpm 등 자식이 띄운 것)를 끝내고, 그룹이 빈 뒤에 돌려준다. 그룹이 기한(GROUP_DEADLINE_MS) 안에 비지 않으면
	 * 답이 있어도 실패로 돌려주고, 남은 그룹을 lingering 에 싣는다. 윈도에서는 자식 하나만 끝낸다
	 */
	ownGroup?: boolean;
};

/** 자식이 끝난 뒤(또는 끝내라고 한 뒤) 그 프로세스 그룹이 비어야 하는 기한 */
export const GROUP_DEADLINE_MS = 5000;
// 실패의 까닭에 싣는 자식 표준 오류의 끝부분
const STDERR_TAIL = 4000;
// 기한 안에 그룹이 비는지 다시 보는 간격
const GROUP_POLL_MS = 10;
// 기한이 지난 그룹을 다시 보는 간격. 처음 간격에서 두 배씩 늘고 마지막 간격에서 멈춘다
const LINGER_FIRST_MS = 50;
const LINGER_LAST_MS = 2000;

const isGone = (error: unknown): boolean => error instanceof Error && 'code' in error && error.code === 'ESRCH';

/** 대상(음수면 그 그룹)이 아직 있다. 신호를 보낼 곳이 없다는 답(ESRCH)이 와야 없다고 본다. 권한이 없어도 있는 것이다 */
const present = (target: number): boolean => {
	try {
		process.kill(target, 0);
		return true;
	} catch (error) {
		return !isGone(error);
	}
};

/** 대상을 끝낸다. 보냈으면 true, 보낼 곳이 없거나 보내지 못했으면 false */
const killTarget = (target: number): boolean => {
	try {
		process.kill(target, 'SIGKILL');
		return true;
	} catch (error) {
		if (!isGone(error)) console.error('프로세스를 끝내지 못했다', error);
		return false;
	}
};

/** ms 만큼 쉰다. signal 이 오면 바로 깬다 */
const pause = (ms: number, signal?: AbortSignal): Promise<void> =>
	new Promise((resolve) => {
		const wake = (): void => {
			clearTimeout(timer);
			signal?.removeEventListener('abort', wake);
			resolve();
		};
		const timer = setTimeout(wake, ms);
		signal?.addEventListener('abort', wake, { once: true });
	});

/** 대상이 빌 때까지 끝내기를 되풀이한다. 비면 true, until 이 지나거나 signal 이 오면 false. delay(n) 은 n 번째로 쉬는 시간이다 */
const drain = async (
	target: number,
	o: { until: number; signal?: AbortSignal; delay(attempt: number): number }
): Promise<boolean> => {
	for (let attempt = 0; ; attempt += 1) {
		if (!present(target)) return true;
		if (o.signal?.aborted === true || Date.now() >= o.until) return false;
		killTarget(target);
		await pause(Math.min(o.delay(attempt), o.until - Date.now()), o.signal);
	}
};

const lingeringGroup = (pid: number): LingeringGroup => ({
	pid,
	gone: (signal) =>
		drain(-pid, { until: Infinity, signal, delay: (attempt) => Math.min(LINGER_FIRST_MS * 2 ** attempt, LINGER_LAST_MS) })
});

export function runJsonChild(req: ChildJsonRequest): Promise<ChildJsonResult> {
	return new Promise((resolve) => {
		let settled = false;
		let timedOut = false;
		let stderr = '';
		let stdout = '';
		let grace: ReturnType<typeof setTimeout> | undefined;
		const settle = (result: ChildJsonResult): void => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			clearTimeout(grace);
			req.signal?.removeEventListener('abort', abort);
			resolve(!result.ok && timedOut ? { ...result, timedOut: true } : result);
		};
		const withStderr = (message: string): string => {
			const tail = stderr.trim();
			return tail === '' ? message : `${message}\n자식의 표준 오류 끝부분:\n${tail}`;
		};
		const fail = (message: string): void => settle({ ok: false, message: withStderr(message), lingering: null });

		// 그룹은 떼어 띄우되(detached) unref 하지 않는다. 자식이 끝날 때까지 기다리고 그 답을 읽는다
		const group = req.ownGroup === true && process.platform !== 'win32';
		const child = spawn(req.command, req.args, { cwd: req.cwd, env: req.env, stdio: ['pipe', 'pipe', 'pipe'], detached: group });
		if (req.priority !== undefined && child.pid !== undefined) {
			try {
				setPriority(child.pid, req.priority);
			} catch {
				// 이미 끝났거나 우선순위를 바꿀 수 없는 기기에서도 같은 종료와 응답 검사를 한다.
			}
		}
		// 출력이 닫히기 전에 돌려줄 때 표준 입출력을 놓는다. 끝난 자식의 출력을 다른 프로세스가 쥐고 있어도 붙잡히지 않는다
		const release = (): void => {
			child.stdin.destroy();
			child.stdout.destroy();
			child.stderr.destroy();
		};
		// 기한 안의 확인. 남은 그룹을 넘기면 그만둔다
		const draining = new AbortController();
		/** 그룹의 기한이 지났다. 그룹이면 남은 그룹을 실패와 함께 돌려준다 */
		const linger = (message: string): void => {
			if (settled) return;
			const pid = child.pid;
			console.error(message);
			release();
			// 남은 그룹은 부른 쪽(lingering.gone)이 맡는다. 이 쪽의 확인은 그만두고, 끝나지 않는 자식이 이 프로세스의 종료를
			// 붙잡지 않게 놓는다
			draining.abort();
			child.unref();
			settle({ ok: false, message: withStderr(message), lingering: group && pid !== undefined ? lingeringGroup(pid) : null });
		};
		const kill = (): void => {
			const pid = child.pid;
			// 그룹째 끝낸다. 그룹이 아니거나 이미 없으면 자식 하나만 끝낸다
			if (group && pid !== undefined && killTarget(-pid)) return;
			child.kill('SIGKILL');
		};

		// 멈춘 까닭. 적힌 뒤로는 답을 읽지 않고 이 까닭으로 돌려준다
		let stopped: string | null = null;
		// 자식이 끝나면(exit) 그룹에 남은 것을 끝내고, 그룹의 기한 안에 비는지 본다. 비었으면 true
		let cleaned: Promise<boolean> | null = null;
		const endGroup = async (): Promise<boolean> => {
			const pid = child.pid;
			if (!group || pid === undefined) return true;
			return drain(-pid, { until: Date.now() + GROUP_DEADLINE_MS, signal: draining.signal, delay: () => GROUP_POLL_MS });
		};
		/** 자식이 끝나고 그룹을 치운 뒤. 기한이 지났으면 남은 그룹을, 멈췄으면 출력을 기다리지 않고 그 까닭을 돌려준다 */
		const afterExit = (empty: boolean): void => {
			if (!empty) {
				linger(`프로세스 그룹이 ${GROUP_DEADLINE_MS}ms 안에 비지 않았다(그룹 ${child.pid})`);
				return;
			}
			if (stopped === null) return;
			release();
			fail(stopped);
		};

		const stop = (reason: string, timeout = false): void => {
			if (stopped !== null || settled) return;
			timedOut = timeout;
			if (cleaned === null) {
				// 아직 도는 자식은 그룹째 끝낸다. 끝났다는 알림(exit)이 오고 그룹이 비면 이 까닭으로 돌려준다
				stopped = `${reason}. 프로세스를 끝냈다`;
				kill();
			} else {
				// 자식은 끝났는데 출력이 닫히지 않았다. 그룹을 치운 뒤 바로 돌려준다
				stopped = `${reason}. 프로세스는 끝났지만 표준 출력이 닫히지 않았다`;
				void cleaned.then(afterExit);
			}
			// 어떤 경우든 그룹의 기한 안에 돌려준다
			grace = setTimeout(
				() => linger(`${reason}. 그 뒤 ${GROUP_DEADLINE_MS}ms 안에 프로세스 그룹이 비지 않았다(그룹 ${child.pid})`),
				GROUP_DEADLINE_MS
			);
		};
		const timer = setTimeout(() => stop(`제한 시간 ${req.timeoutMs}ms 를 넘겼다`, true), req.timeoutMs);
		const abort = (): void => stop('멈추라는 신호를 받았다');
		if (req.signal?.aborted === true) abort();
		else req.signal?.addEventListener('abort', abort, { once: true });
		child.on('exit', () => {
			if (settled) return;
			cleaned = endGroup();
			void cleaned.then(afterExit);
		});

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
			if (req.text) {
				settle({ ok: true, value: stdout });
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
		// close 는 exit 뒤에 온다. 그룹이 빈 뒤에 답을 읽어 돌려준다. 기한이 지났으면 afterExit 가 이미 돌려주었다
		child.on('close', (code, signal) => {
			void (cleaned ?? Promise.resolve(true)).then((empty) => {
				if (empty) finish(code, signal);
			});
		});

		// 자식이 요청을 읽기 전에 죽으면 쓰기가 EPIPE 로 실패한다. 그 실패는 close 가 알린다
		child.stdin.on('error', () => {});
		child.stdin.end(`${JSON.stringify(req.input)}\n`);
	});
}
