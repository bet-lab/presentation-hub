/** 격리한 시험 서버에서만 파일 단위 저장 경계를 연다. URL의 id 외에 경로 재료를 받지 않는다. */
import { singleStringField } from './write-request.wire.ts';
import { decode, fileTag, refused, responseHeaders } from './write-request.server.ts';

export const TEST_FILE_LIMIT = 64 * 1024;

/** SvelteKit의 빌드 설정은 쓰기 권한이 아니다. 실행 중인 시험 프로세스에서 명시한 경우만 시험 자원을 연다. */
export function writeSettings(env: NodeJS.ProcessEnv) {
	const test = env.NODE_ENV === 'test';
	// adapter-node가 주소를 기본 HTTPS로 재구성한다. 별도의 ORIGIN을 정하지 않은 로컬 수신 주소만 HTTP다.
	const loopback = !env.ORIGIN && env.HOST === '127.0.0.1' && /^[1-9][0-9]{0,4}$/.test(env.PORT ?? '') && Number(env.PORT) <= 65535;
	return {
		testResources: test && env.HUB_TEST_WRITE_RESOURCES === '1',
		// 빌드가 몇 번 시작했는지 세는 시험은 미리 만드는 답의 빌드가 끼면 차례를 알 수 없다.
		skipPrepare: test && env.HUB_TEST_SKIP_PREPARE === '1',
		localOrigin: loopback ? 'http://127.0.0.1:' + env.PORT : undefined
	};
}

/** 매처를 통과해 이미 디코딩한 id로만 경로를 만든다. */
export function testPath(id: string): string | null {
	return /^[a-z0-9-]{1,64}$/.test(id) ? 'write-tests/' + id + '.json' : null;
}

/** 읽는 쪽도 시험 형식 외의 파일은 내보내지 않는다. */
export function testFile(bytes: Uint8Array | null): Response {
	if (bytes !== null && bytes.length <= TEST_FILE_LIMIT) {
		const text = decode(bytes);
		if (text !== null && singleStringField(text, 'title') !== null) {
			return new Response(text, { headers: responseHeaders(fileTag(bytes)) });
		}
	}
	return refused(404, '파일을 찾지 못했습니다.');
}
