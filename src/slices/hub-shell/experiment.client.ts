import { parseResult, parseStatus, type ExperimentCommand, type ExperimentResult } from './experiment.wire.ts';
import { readWriteMessage } from './write-review.wire.ts';

const unknown = '처리 결과를 확인하지 못했습니다. 다시 실행하기 전에 실험 상태와 보관 목록을 확인하세요.';
const unreadable = '실험 상태를 불러오지 못했습니다. 연결을 확인하고 다시 시도하세요.';
const options = { cache: 'no-store', redirect: 'error', mode: 'same-origin' } as const;

/** 이미 읽은 본문이 있으면 같은 응답을 두 번 읽지 않는다. */
async function reason(response: Response, fallback: string, body?: unknown) {
	if (response.status === 403) return '읽기 전용이라 실험을 바꿀 수 없습니다.';
	if (response.status === 412) return '확인한 내용이나 편집 권한이 바뀌었습니다. 최신 상태를 다시 확인하세요.';
	if (response.status === 404) return '실험을 찾지 못했습니다. 실험 목록에서 이름과 보관 여부를 확인하세요.';
	if (response.status === 429) return '요청이 많습니다. 잠시 후 상태를 다시 확인하세요.';
	if (response.status === 409 || response.status === 422 || response.status === 400) {
		return readWriteMessage(body === undefined ? await response.json().catch(() => null) : body) ?? fallback;
	}
	if (response.status >= 500) return '서버 오류(' + response.status + '). ' + fallback;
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
		const body: unknown = await response.json().catch(() => null);
		const result = parseResult(body, command);
		if (result?.state === 'warning') return response.status === 409 ? { result } : { error: unknown };
		if (!response.ok) return { error: await reason(response, unknown, body) };
		if (result) return { result };
	} catch {
		// 서버에서는 이미 끝났을 수 있다.
	}
	return { error: unknown };
}

/** 합친 결과를 알리는 글이다. 버전으로 남긴 슬라이드는 장수로, 남기지 못한 덱은 서버가 준 까닭을 한 줄씩 적는다. */
export function landedText({ kept = [], unkept = [] }: Extract<ExperimentResult, { state: 'landed' }>) {
	const count = kept.reduce((sum, { segments }) => sum + segments.length, 0);
	return ['라이브에 반영했습니다.' + (count ? ` 슬라이드 ${count}장의 앞 모습을 버전으로 남겼습니다.` : ''),
		...unkept.map(({ deck, message }) => (deck === null ? '' : deck + ': ') + message)].join('\n');
}
