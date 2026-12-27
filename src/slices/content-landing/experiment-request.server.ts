/** 같은 기기의 CLI에만 작업 사본과 촬영 파일의 실제 경로를 돌려준다. */
import { forwarded } from '../../platform/editor.server.ts';
import {
	readExperimentCommand, type ExperimentCommandJson, type ExperimentCommandResponseJson
} from './command-experiment.wire.ts';
import { HUB_COMMAND_VERSION, HUB_COMMAND_VERSION_HEADER } from './command.wire.ts';
import { decode, jsonHeaders, limitedBody, responseHeaders } from './write-request.server.ts';
import { fieldCount } from './write-request.wire.ts';

export const reply = (body: ExperimentCommandResponseJson, status = 200) =>
	Response.json(body, { status, headers: responseHeaders() });
export const reject = (code: string, message: string, status = 409) => reply({ state: 'rejected', code, message }, status);
export const experimentDisabled = () => reject('read-only', '이 허브에서는 작업 사본을 변경할 수 없습니다.', 403);
export const experimentUnknown = () => reply({
	state: 'unknown', code: 'recovery-needed', message: '작업 결과를 확인하지 못했습니다. hub status로 상태를 확인하세요.'
}, 503);

/**
 * adapter-node가 URL을 HTTPS로 만들 수 있다. 설정한 루프백 수신 주소와 CLI가 보낸 원래 출처를 각각 대조한다. 다른 기기도 Host와 Origin을 이
 * 기기의 주소로 꾸밀 수 있어, 프록시를 거친 요청은 그 값과 관계없이 거절한다.
 */
export async function localCommand<T extends object>(
	request: Request, localOrigin: string | undefined, parse: (value: unknown) => T | null, limit: number
): Promise<T | Response> {
	if (request.method !== 'POST') return reject('method', 'POST 요청이 필요합니다.', 405);
	if (request.headers.get(HUB_COMMAND_VERSION_HEADER) !== HUB_COMMAND_VERSION) {
		return reject('version-mismatch', 'CLI와 서버를 같은 판으로 갱신하세요.', 409);
	}
	if (forwarded(request.headers) || !localOrigin || new URL(localOrigin).host !== new URL(request.url).host ||
		(request.headers.has('host') && request.headers.get('host') !== new URL(localOrigin).host) ||
		request.headers.get('origin') !== localOrigin || request.headers.has('sec-fetch-site')) {
		return reject('origin', '허브와 같은 기기의 명령으로 실행하세요.', 403);
	}
	if (jsonHeaders(request, localOrigin)) return reject('content-type', 'UTF-8 JSON이 필요합니다.', 415);
	const bytes = await limitedBody(request, limit);
	if (bytes instanceof Response) return reject('body', '요청 본문의 크기와 형식을 확인하세요.', bytes.status);
	const text = decode(bytes);
	if (text !== null) {
		try {
			const input = parse(JSON.parse(text));
			if (input && fieldCount(text) === fieldCount(JSON.stringify(input))) return input;
		} catch {
			// 손상된 JSON은 명령을 실행하지 않고 거절한다.
		}
	}
	return reject('invalid-command', '명령과 작업 사본 정보를 확인하세요.', 400);
}

/** 작업 사본 선택과 편집 명령에는 매체 계획을 받는 큰 본문 한도를 적용하지 않는다. */
export function experimentRequest(request: Request, localOrigin?: string): Promise<ExperimentCommandJson | Response> {
	return localCommand(request, localOrigin, readExperimentCommand, 8192);
}
