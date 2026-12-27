/**
 * 화면에는 고정한 문구로만 답한 실패를 운영 로그에 한 줄로 남긴다. 하던 일, Git 하위 명령이나 오류 코드, 걸린 시간만 적는다. 오류의
 * 글과 명령 인자에는 기기 경로와 내용이 들어 있으므로 적지 않는다.
 */
import { failedGitCommand } from '../../platform/git.server.ts';

const QUIET_MS = 60_000;

/** 마지막으로 남긴 때와 그 뒤에 남기지 않은 횟수다. 열쇠에는 걸린 시간을 넣지 않는다. */
const lines = new Map<string, { at: number; skipped: number }>();

const explained = new WeakSet<Error>();

/** 이유를 이미 다른 줄에 적는 거절이다. 여기에 한 번 더 적지 않는다. */
export function explainedFailure(message: string): Error {
	const error = new Error(message);
	explained.add(error);
	return error;
}

/** 코드 자리에도 임의의 글이 올 수 있다. Node와 운영체제가 쓰는 이름만 받는다. */
const named = (value: unknown) => typeof value === 'string' && /^[A-Z][A-Z0-9_]{1,63}$/.test(value) ? value : null;

function reasonOf(cause: unknown): string {
	if (!(cause instanceof Error)) return 'unknown';
	const code = 'code' in cause ? cause.code : null;
	const signal = 'signal' in cause ? cause.signal : null;
	const detail = named(code) ?? named(signal) ?? (typeof code === 'number' ? 'exit ' + code : null);
	const command = failedGitCommand(cause);
	if (command) return ['git', command, detail].filter(Boolean).join(' ');
	return detail ?? (/^[A-Za-z]{1,40}$/.test(cause.name) ? cause.name : 'Error');
}

/** 요청한 쪽이 끊은 일은 실패가 아니다. 끊은 Git 명령의 오류에는 코드만 남아 있다. */
const cancelled = (cause: Error) => cause.name === 'AbortError' || ('code' in cause && cause.code === 'ABORT_ERR');

/** 오류를 다시 던지지 않는 자리에서 바로 부른다. elapsed는 걸린 시간을 잰 자리만 준다. */
export function logFailure(kind: string, cause: unknown, elapsed?: number): void {
	if (cause instanceof Error && (cancelled(cause) || explained.has(cause))) return;
	const now = performance.now();
	const line = kind + ' · ' + reasonOf(cause);
	const last = lines.get(line);
	if (last && now - last.at < QUIET_MS) {
		last.skipped++;
		return;
	}
	lines.set(line, { at: now, skipped: 0 });
	console.warn('[content-landing] failed: ' + line + (elapsed === undefined ? '' : ' · ' + Math.round(elapsed) + 'ms') +
		(last?.skipped ? ' (+' + last.skipped + ')' : ''));
}

// 덱만 고친 저장은 이보다 짧다. 넘은 쓰기만 적어 로그가 저장마다 늘지 않게 한다.
const SLOW_MS = 5000;

/** 쓰기 하나가 앞선 쓰기를 기다린 시간과 차례 안에서 쓴 시간을 단계와 함께 적는다. 느린 저장의 까닭을 다시 재지 않고도 알 수 있다. */
export function logSlowTurn(kind: string, waited: number, ran: number, steps: string): void {
	if (waited + ran < SLOW_MS) return;
	console.info(`[content-landing] slow: ${kind} · waited ${Math.round(waited)}ms · ran ${Math.round(ran)}ms` + (steps && ` (${steps})`));
}

/** 실패를 삼켜 고정 문구로 바꾸는 자리마다 이것으로 감싼다. 오류는 그대로 다시 던진다. */
export async function withFailureLog<T>(kind: string, job: () => Promise<T>): Promise<T> {
	const started = performance.now();
	try {
		return await job();
	} catch (cause) {
		logFailure(kind, cause, performance.now() - started);
		throw cause;
	}
}
