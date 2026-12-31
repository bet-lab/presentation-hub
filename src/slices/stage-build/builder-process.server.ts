import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { GROUP_DEADLINE_MS, runJsonChild, type LingeringGroup } from '../../platform/child-json.server.ts';
import { buildGeneration } from './builder.server.ts';
import {
	buildMessage,
	invalidRequestJson,
	readBuildJson,
	readBuildRequest,
	type BuildJson,
	type BuildRequestJson,
	type PathScopeJson
} from './generation.wire.ts';
import { pathScopeOf } from './path-scope.server.ts';
import type { ListScenes, ThemeContractJson } from './ports.ts';

// 빌드는 서버가 띄운 따로 된 프로세스에서 돈다. 컴파일이 실패하거나 멈춰도 서버는 계속 돈다(설계 5.2절).
// 이 파일은 vite 를 불러오지 않는다. 서버가 이 파일을 쓴다.

type Interruption = NonNullable<Extract<BuildJson, { ok: false }>['interrupted']>;

/** 원문에는 소스와 경로가 섞일 수 있다. 검사 도중 막힌 까닭만 전달한다. */
export function interruptionMessage(reason: Interruption) {
	switch (reason) {
		case 'timeout': return '검사가 제한 시간을 넘겼습니다. 잠시 뒤 다시 시도하세요.';
		case 'process': return '검사 결과를 받지 못했습니다. 잠시 뒤 다시 시도하세요.';
		case 'network': return '검사에 필요한 패키지를 내려받지 못했습니다. 네트워크 연결을 확인하고 다시 시도하세요.';
		case 'resources': return '기기 자원 문제로 검사를 마치지 못했습니다. 디스크 공간과 메모리를 확인하세요.';
	}
}

const failed = (message: string, interrupted: Interruption = 'process'): BuildJson => ({
	ok: false, interrupted,
	errors: [{ rule: 'compile-failed', scene: null, message }]
});

const cleanupFailed = (message: string, interrupted: Interruption): BuildJson => ({
	ok: false, interrupted,
	errors: [{ rule: 'builder-cleanup-failed', scene: null, message }]
});

type BuilderOptions = { builderJs: string; timeoutMs: number; priority?: number; signal?: AbortSignal; scope?: PathScopeJson };

/**
 * 빌더 한 번의 결과. lingering 은 그룹의 기한 안에 비지 않은 빌더의 프로세스 그룹이다. 그때 reply 는 builder-cleanup-failed
 * 거절이다. 부른 쪽은 그 그룹이 빌 때까지(lingering.gone) 다음 빌더를 띄우지 않는다
 */
export type BuilderRun = { reply: BuildJson; lingering: LingeringGroup | null };

/**
 * 빌더 프로세스(build/builder.js)를 띄워 요청 한 줄을 보내고 답 한 줄을 받는다. 빌더는 제 프로세스 그룹에서 돈다.
 * 빌더가 어떻게 끝나든 그 그룹에 남은 것을 끝내고, 그룹이 빈 뒤에 돌려준다. 제한 시간을 넘기거나 signal 이 오면
 * 그룹을 끝내고, 그 뒤 그룹의 기한 안에 돌려준다(빌더가 이미 끝났고 출력만 닫히지 않았어도 같다).
 * 그룹이 기한 안에 비지 않으면 빌더의 답이 있어도 builder-cleanup-failed 로 돌려주고 남은 그룹을 싣는다.
 * 프로세스가 죽거나 답을 읽을 수 없어도 던지지 않고 ok: false 를 돌려준다.
 * 진단의 경로는 scope 로 한 번 더 바꾼다. scope 가 없으면 요청에서 푼다.
 */
export async function runBuilder(req: BuildRequestJson, o: BuilderOptions): Promise<BuilderRun> {
	const scope = o.scope ?? pathScopeOf(req);
	const result = await runJsonChild({
		command: process.execPath,
		args: [o.builderJs],
		input: req,
		timeoutMs: o.timeoutMs,
		priority: o.priority,
		signal: o.signal,
		// 빌더가 띄운 설치(pnpm)도 함께 끝내야, 다음 빌드의 설치가 남은 설치와 겹치지 않는다
		ownGroup: true
	});
	if (!result.ok && result.lingering !== null) {
		const message =
			`빌드 프로세스(빌더와 그것이 띄운 설치 등)를 ${GROUP_DEADLINE_MS / 1000}초 안에 끝내지 못했다. ` +
			`그 프로세스가 모두 끝날 때까지 다음 빌드를 시작하지 않는다: ${result.message}`;
		return { reply: cleanupFailed(buildMessage(message, scope), result.timedOut ? 'timeout' : 'process'), lingering: result.lingering };
	}
	if (!result.ok) {
		return { reply: failed(buildMessage(`빌더 프로세스가 답하지 못했다: ${result.message}`, scope), result.timedOut ? 'timeout' : 'process'), lingering: null };
	}
	const reply = readBuildJson(result.value);
	if (reply === null) return { reply: failed('빌더 프로세스의 답을 읽을 수 없다'), lingering: null };
	if (reply.ok) {
		const themeErrors = reply.themeErrors.map((e) => ({ ...e, message: buildMessage(e.message, scope) }));
		return { reply: { ...reply, themeErrors }, lingering: null };
	}
	return {
		reply: { ...reply, errors: reply.errors.map((e) => ({ ...e, message: buildMessage(e.message, scope) })) },
		lingering: null
	};
}

/**
 * 빌더를 한 번 띄워 답만 돌려준다(runBuilder 의 reply). 남은 그룹은 알리지 않으므로, 빌드를 이어서 띄우는 곳은
 * runBuilder 를 쓴다
 */
export async function runBuilderProcess(req: BuildRequestJson, o: BuilderOptions): Promise<BuildJson> {
	return (await runBuilder(req, o)).reply;
}

// 요청은 줄바꿈이나 입력의 끝으로 끝나는 한 줄이다
const readOneLine = async (stdin: NodeJS.ReadableStream): Promise<string> => {
	const lines = createInterface({ input: stdin, crlfDelay: Infinity });
	const first = new Promise<string>((resolve) => {
		lines.once('line', resolve);
		lines.once('close', () => resolve(''));
	});
	const line = await first;
	lines.close();
	return line;
};

const writeLine = async (stdout: NodeJS.WritableStream, reply: BuildJson): Promise<void> => {
	if (!stdout.write(`${JSON.stringify(reply)}\n`)) await once(stdout, 'drain');
};

/**
 * 빌더 프로세스의 본체. 요청 한 줄을 읽어 세대를 빌드하고 결과 한 줄을 쓴다. 어느 뿌리를 훑을지는 요청을 읽은 뒤 정한다.
 * 테마 계약은 배선이 scene-kit 에서 읽어 넘긴다.
 * 표준 출력에는 그 한 줄만 쓴다. 의존성이 console.log 로 쓰는 기록도 표준 오류로 돌린다.
 */
export async function builderMain(
	stdin: NodeJS.ReadableStream,
	stdout: NodeJS.WritableStream,
	listScenes: ListScenes,
	themeContract: ThemeContractJson
): Promise<void> {
	const toStderr = (...args: unknown[]): void => console.error(...args);
	console.log = toStderr;
	console.info = toStderr;
	console.debug = toStderr;

	const line = await readOneLine(stdin);
	let data: unknown;
	try {
		data = JSON.parse(line);
	} catch {
		await writeLine(stdout, invalidRequestJson('요청이 JSON 이 아니다'));
		return;
	}
	const req = readBuildRequest(data);
	if (req === null) {
		await writeLine(stdout, invalidRequestJson('요청의 꼴이 맞지 않다: { hubRoot, contentRoot, cacheDir } 는 절대 경로다'));
		return;
	}
	let reply: BuildJson;
	try {
		reply = await buildGeneration(req, listScenes, themeContract);
	} catch (error) {
		// 결함이나 인프라 장애. 부른 쪽이 기다리지 않게 답은 쓴다
		console.error(error);
		reply = failed('빌드가 예기치 않게 멈췄다. 빌더의 오류 기록을 확인한다.');
	}
	await writeLine(stdout, reply);
}
