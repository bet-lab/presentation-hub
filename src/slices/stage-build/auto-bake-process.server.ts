import { isAbsolute, join } from 'node:path';
import { runJsonChild } from '../../platform/child-json.server.ts';
import { readAutoBakeRequest, readAutoBakeResult, type AutoBakeRequestJson, type AutoBakeResultJson } from './auto-bake.wire.ts';
import { bakeMediaHash } from './bake-sources.server.ts';
import { buildMessage } from './generation.wire.ts';
import { pathScopeOf, realOrSame } from './path-scope.server.ts';

const failed = (message: string): AutoBakeResultJson => ({ ok: false, reason: 'failed', message });
const aborted = (): AutoBakeResultJson => ({ ok: false, reason: 'aborted', message: '자동 굽기를 중단했다' });

/** 서버는 Vite 나 매체 바이트를 읽지 않는다. 성공하면 stagingDir 에 ZIP이 있고, 크기 한도 안이면 HTML도 있다. */
export async function runAutoBake(
	request: AutoBakeRequestJson, signal?: AbortSignal, shutdown?: AbortSignal
): Promise<AutoBakeResultJson> {
	if (signal?.aborted) return aborted();
	const req = readAutoBakeRequest(request, isAbsolute);
	if (!req) return failed('자동 굽기 요청의 꼴이 맞지 않다');
	const result = await runJsonChild({
		command: process.execPath,
		args: [join(req.hubRoot, 'build/auto-bake.js')],
		input: req,
		timeoutMs: 120_000,
		ownGroup: true,
		signal
	});
	// pnpm 등 남은 자식까지 정리한 뒤에야 다음 작업이 같은 캐시와 설치 폴더를 쓸 수 있다.
	// 작업 취소 신호는 이미 켜져 있을 수 있다. 서버를 닫을 때만 정리 대기를 그만둔다.
	if (!result.ok && result.lingering && !await result.lingering.gone(shutdown)) return aborted();
	if (signal?.aborted) return aborted();
	const scope = pathScopeOf(req);
	const clean = (message: string) => buildMessage(message, {
		...scope, roots: [...scope.roots, req.stagingDir, realOrSame(req.stagingDir)]
	});
	if (!result.ok) return failed(result.timedOut ? '자동 굽기가 제한 시간을 넘겼습니다.' : clean(result.message));
	const reply = readAutoBakeResult(result.value, req.id);
	if (!reply || (reply.ok && reply.mediaHash !== bakeMediaHash(reply))) {
		return failed('자동 굽기 프로세스의 답을 읽을 수 없다');
	}
	return reply.ok ? reply : { ...reply, message: clean(reply.message) };
}
