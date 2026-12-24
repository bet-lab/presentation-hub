import { parseResult, parseStatus, type ExperimentCommand } from './experiment.wire.ts';
import { readWriteMessage } from './write-review.wire.ts';

const unknown = '처리 결과를 확인하지 못했습니다. 다시 실행하기 전에 실험 상태와 보관 목록을 확인하세요.';
const unreadable = '실험 상태를 읽지 못했습니다. 연결을 확인하고 다시 시도하세요.';
const options = { cache: 'no-store', redirect: 'error', mode: 'same-origin' } as const;

async function reason(response: Response, fallback: string) {
	if (response.status === 403) return '이 작업 공간은 읽기 전용입니다. 실험을 변경할 권한이 없습니다.';
	if (response.status === 412) return '확인한 내용이나 편집 권한이 바뀌었습니다. 최신 상태를 다시 확인하세요.';
	if (response.status === 409 || response.status === 422) {
		return readWriteMessage(await response.json().catch(() => null)) ?? fallback;
	}
	return fallback;
}

export async function loadExperiment(url: string, name: string | null, signal: AbortSignal) {
	const address = name === null ? url : url + '?name=' + encodeURIComponent(name);
	try {
		const response = await fetch(address, { ...options, signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]) });
		if (!response.ok) return { error: await reason(response, unreadable) };
		const status = parseStatus(await response.json(), response.headers.get('etag'), name);
		if (status) return { status };
	} catch {
		// 실패한 조회의 이전 태그를 다시 쓰지 않는다.
	}
	return { error: unreadable };
}

// 실험을 만들거나 반영하는 요청은 앞선 저장과 검사를 기다린다. CLI와 같은 시간을 기다린다.
const COMMAND_TIMEOUT_MS = 30 * 60_000;

/** 응답이 끊겨도 같은 명령을 되풀이하지 않는다. */
export async function changeExperiment(url: string, command: ExperimentCommand, tag: string) {
	try {
		const response = await fetch(url, {
			...options, method: 'POST', signal: AbortSignal.timeout(COMMAND_TIMEOUT_MS),
			headers: { 'content-type': 'application/json', ...(command.action === 'create' ? { 'if-none-match': '*' } : { 'if-match': tag }) },
			body: JSON.stringify(command)
		});
		if (!response.ok) return { error: await reason(response, unknown) };
		const result = parseResult(await response.json(), command);
		if (result) return { result };
	} catch {
		// 서버에서는 이미 끝났을 수 있다.
	}
	return { error: unknown };
}
