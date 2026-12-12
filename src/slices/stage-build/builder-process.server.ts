import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { runJsonChild } from '../../platform/child-json.server.ts';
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
import type { ListScenes } from './ports.ts';

// 빌드는 서버가 띄운 따로 된 프로세스에서 돈다. 컴파일이 실패하거나 멈춰도 서버는 계속 돈다(설계 5.2절).
// 이 파일은 vite 를 불러오지 않는다. 서버가 이 파일을 쓴다.

const failed = (message: string): BuildJson => ({
	ok: false,
	errors: [{ rule: 'compile-failed', scene: null, message }]
});

/**
 * 빌더 프로세스(build/builder.js)를 띄워 요청 한 줄을 보내고 답 한 줄을 받는다. 제한 시간을 넘기거나 signal 이 오면
 * 프로세스를 끝내고 그 프로세스가 끝난 뒤에 돌려준다. 프로세스가 죽거나 답을 읽을 수 없어도 던지지 않고 ok: false 를 돌려준다.
 * 진단의 경로는 scope 로 한 번 더 바꾼다. scope 가 없으면 요청에서 푼다.
 */
export async function runBuilderProcess(
	req: BuildRequestJson,
	o: { builderJs: string; timeoutMs: number; signal?: AbortSignal; scope?: PathScopeJson }
): Promise<BuildJson> {
	const scope = o.scope ?? pathScopeOf(req);
	const result = await runJsonChild({
		command: process.execPath,
		args: [o.builderJs],
		input: req,
		timeoutMs: o.timeoutMs,
		signal: o.signal,
		// 빌더가 띄운 설치(pnpm)도 함께 끝내야, 다음 빌드의 설치가 남은 설치와 겹치지 않는다
		ownGroup: true
	});
	if (!result.ok) return failed(buildMessage(`빌더 프로세스가 답하지 못했다: ${result.message}`, scope));
	const reply = readBuildJson(result.value);
	if (reply === null) return failed('빌더 프로세스의 답을 읽을 수 없다');
	if (reply.ok) return reply;
	return { ok: false, errors: reply.errors.map((e) => ({ ...e, message: buildMessage(e.message, scope) })) };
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
 * 표준 출력에는 그 한 줄만 쓴다. 의존성이 console.log 로 쓰는 기록도 표준 오류로 돌린다.
 */
export async function builderMain(
	stdin: NodeJS.ReadableStream,
	stdout: NodeJS.WritableStream,
	listScenes: ListScenes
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
		reply = await buildGeneration(req, listScenes);
	} catch (error) {
		// 결함이나 인프라 장애. 부른 쪽이 기다리지 않게 답은 쓴다
		console.error(error);
		reply = failed('빌드가 예기치 않게 멈췄다. 빌더의 오류 기록을 확인한다.');
	}
	await writeLine(stdout, reply);
}
