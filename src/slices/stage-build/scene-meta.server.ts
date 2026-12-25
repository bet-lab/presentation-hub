import { spawn } from 'node:child_process';
import { readFile, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { InlineConfig } from 'vite';
import { readSceneMetaJson, type SceneMetaJson } from './generation.wire.ts';
import { machineTrouble } from './machine-trouble.server.ts';

// 장면 메타를 얻는 길. scene.ts 의 선언은 코드(defineScene 호출)라서, 묶어서 실제로 평가해야 JSON 이 나온다.
// 빌더는 장면마다 진입 모듈(scene.ts 의 선언을 scene-kit 의 sceneMeta 로 옮겨 default 로 내보낸다)을 가진 묶음을
// 하나 더 만들고(메타 묶음), 그 묶음을 별도 Node 프로세스에서 불러 장면마다 메타를 얻는다.
//
// 별도 프로세스로 부르는 까닭은 셋이다. 장면 코드가 불러올 때 멈추거나 프로세스를 끝내도 빌더는 그 장면의 실패로
// 받아야 하고, 묶음의 주소는 빌드마다 정해지므로 이 리포의 코드가 계산한 주소를 import() 하지 않게 한다.
// 그리고 그 프로세스에는 Node 의 권한 모델(--permission)을 걸어, 장면 코드가 묶음 폴더 밖의 파일을 읽거나 쓰지
// 못하고 다른 프로세스를 띄우지 못하게 한다. 빌더의 환경 변수도 물려주지 않는다. 선언은 값을 적는 코드라 그럴 일이 없다.

const RUNNER = '_evaluate.mjs';
const RESULT = '_result.jsonl';
/** 메타 묶음을 평가하는 프로세스의 제한 시간. 장면 선언은 값을 적는 코드라 보통 수십 ms 에 끝난다 */
export const META_TIMEOUT_MS = 30_000;

/** 메타 묶음의 진입 파일 이름. 장면 id 는 소문자·숫자·하이픈이라 파일 이름으로 그대로 쓴다 */
const entryFile = (id: string): string => `${id}.mjs`;

/**
 * 메타 묶음의 출력 설정. 장면마다 `<id>.mjs` 하나를 dir 에 쓴다. Node 가 바로 읽을 ES 모듈이고,
 * 줄이지 않는다(읽지 못했을 때의 오류가 원래 이름을 가리키게 한다).
 */
export function metaBuild(dir: string, entries: Record<string, string>): NonNullable<InlineConfig['build']> {
	return {
		outDir: dir,
		emptyOutDir: true,
		minify: false,
		reportCompressedSize: false,
		modulePreload: { polyfill: false },
		rolldownOptions: {
			input: entries,
			preserveEntrySignatures: 'strict',
			output: {
				format: 'es',
				entryFileNames: '[name].mjs',
				chunkFileNames: 'chunks/[name]-[hash].mjs',
				assetFileNames: 'assets/[name]-[hash][extname]'
			}
		}
	};
}

// 장면을 하나씩 불러 그 결과를 한 줄씩 적는다. 시작을 먼저 적어, 끝을 적지 못한 장면(멈춤, 프로세스 종료)을 가린다.
// 결과는 표준 출력이 아니라 파일에 적는다. 장면이 표준 출력에 무엇을 쓰든 섞이지 않는다.
// 줄은 동기로 적으므로, 마지막 장면까지 적은 뒤에는 스스로 끝낸다. 장면이 불러올 때 연 타이머나 핸들이 남아 있어도
// 제한 시간까지 기다리지 않는다. 결과를 적지 못하면(디스크가 찼을 때) 장면이 프로세스를 끝낸 것과 가리도록 정한 번호로 끝낸다.
const UNWRITTEN = 74;
const runnerSource = (ids: readonly string[]): string =>
	[
		"import { appendFileSync, writeFileSync } from 'node:fs';",
		`const result = new URL(${JSON.stringify(`./${RESULT}`)}, import.meta.url);`,
		'const { exit } = process;',
		'const note = (line) => {',
		"\tconst text = JSON.stringify(line) + '\\n';",
		`\ttry { appendFileSync(result, text); } catch { exit(${UNWRITTEN}); }`,
		'};',
		"writeFileSync(result, '');",
		`for (const id of ${JSON.stringify(ids)}) {`,
		"\tnote({ id, state: 'start' });",
		'\ttry {',
		'\t\tconst module = await import(`./${id}.mjs`);',
		"\t\tnote({ id, state: 'done', meta: JSON.parse(JSON.stringify(module.default ?? null)) });",
		'\t} catch (error) {',
		"\t\tnote({ id, state: 'failed', message: error instanceof Error ? error.message : String(error) });",
		'\t}',
		'}',
		"note({ state: 'end' });",
		'process.exit(0);',
		''
	].join('\n');

type Outcome = { state: 'start' } | { state: 'done'; meta: unknown } | { state: 'failed'; message: string };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/** 평가하는 프로세스가 끝까지 돌았는가 */
const ran = (text: string): boolean => text.endsWith('{"state":"end"}\n');

/** 결과 파일의 줄들. 장면마다 마지막 줄이 그 장면의 결과다. 읽지 못하는 줄(쓰다 끊긴 줄)은 버린다 */
const readOutcomes = (text: string): Map<string, Outcome> => {
	const outcomes = new Map<string, Outcome>();
	for (const line of text.split('\n')) {
		let parsed: unknown;
		try {
			parsed = JSON.parse(line);
		} catch {
			continue;
		}
		if (!isRecord(parsed) || typeof parsed.id !== 'string') continue;
		if (parsed.state === 'start') outcomes.set(parsed.id, { state: 'start' });
		else if (parsed.state === 'done') outcomes.set(parsed.id, { state: 'done', meta: parsed.meta });
		else if (parsed.state === 'failed') {
			outcomes.set(parsed.id, { state: 'failed', message: typeof parsed.message === 'string' ? parsed.message : '' });
		}
	}
	return outcomes;
};

/**
 * 평가 프로세스의 끝. scene 은 스스로 끝난 것(장면이 불러올 때 끝냈을 수 있다), timeout 은 제한 시간에 끊긴 것, process 는 신호로 죽거나
 * 뜨지 못하거나 결과를 적지 못한 것이다.
 */
type Ending = 'scene' | 'timeout' | 'process';

/**
 * 평가 프로세스를 끝까지 기다린다. 어떻게 끝났든(제한 시간, 장면이 부른 종료, 죽음, 띄우지 못함) 던지지 않고 그 끝을 돌려준다.
 * 프로세스의 표준 출력과 오류는 받지 않는다. 결과는 파일로만 받는다.
 * 읽기는 묶음 폴더(reads. 적힌 경로와 링크를 푼 경로)만, 쓰기는 결과 파일(writes)만 연다.
 * 환경 변수는 비워서 띄운다. 빌더가 가진 값(NODE_OPTIONS 포함)이 장면 코드에 닿지 않는다.
 */
const run = (file: string, cwd: string, reads: string[], writes: string[], timeoutMs: number): Promise<Ending> =>
	new Promise((resolve) => {
		const args = [
			'--permission',
			...reads.map((path) => `--allow-fs-read=${path}`),
			...writes.map((path) => `--allow-fs-write=${path}`),
			file
		];
		const child = spawn(process.execPath, args, { cwd, env: {}, stdio: 'ignore' });
		let late = false;
		const timer = setTimeout(() => {
			late = true;
			child.kill('SIGKILL');
		}, timeoutMs);
		const done = (ending: Ending): void => {
			clearTimeout(timer);
			resolve(ending);
		};
		child.on('error', () => done('process'));
		// 신호로 죽었으면 code 가 없다
		child.on('close', (code) => done(late ? 'timeout' : code === null || code === UNWRITTEN ? 'process' : 'scene'));
	});

/** cause 가 scene 이면 그 장면의 잘못이다(던진 것, 꼴이 틀린 것 포함). 나머지는 기기가 느리거나 모자라 난 것일 수 있다 */
export type SceneMetaFailure = { scene: string; detail: string; cause: Ending };
export type SceneMetasResult =
	| { ok: true; metas: Map<string, SceneMetaJson> }
	| { ok: false; failures: SceneMetaFailure[]; metas: Map<string, SceneMetaJson> };

/**
 * dir 의 메타 묶음을 평가해 장면 id 마다 메타를 얻는다. 평가하지 못했거나 꼴이 틀린 장면은 까닭과 함께 모두 모은다.
 * 끝을 적지 못한 장면이 있으면 그 뒤의 장면은 평가하지 못한 것이고, 그 장면 하나만 실패로 적는다.
 * 장면 없이 부르면 평가하는 프로세스가 뜨고 결과를 적는지만 본다.
 */
export async function evaluateSceneMetas(
	dir: string,
	ids: readonly string[],
	timeoutMs: number = META_TIMEOUT_MS
): Promise<SceneMetasResult> {
	await writeFile(join(dir, RUNNER), runnerSource(ids));
	await writeFile(join(dir, RESULT), '');
	// Node 는 모듈을 링크를 푼 경로로 읽는다. 적힌 경로와 푼 경로가 다르면 둘 다 연다
	const places = [...new Set([dir, await realpath(dir)])];
	const ending = await run(
		join(dir, RUNNER),
		dir,
		places,
		places.map((place) => join(place, RESULT)),
		timeoutMs
	);
	const result = await readFile(join(dir, RESULT), 'utf8');
	const outcomes = readOutcomes(result);

	const metas = new Map<string, SceneMetaJson>();
	const failures: SceneMetaFailure[] = [];
	for (const id of ids) {
		const outcome = outcomes.get(id);
		if (outcome === undefined) continue;
		if (outcome.state === 'start') {
			const detail = `${entryFile(id)} 의 평가가 끝나지 않았다. 불러올 때 멈추거나 프로세스를 끝내는 코드가 있는지 본다`;
			failures.push({ scene: id, detail, cause: ending });
		} else if (outcome.state === 'failed') {
			failures.push({ scene: id, detail: outcome.message, cause: machineTrouble(outcome.message) ? 'process' : 'scene' });
		} else {
			const meta = readSceneMetaJson(outcome.meta);
			if (meta === null) {
				const detail = '선언에서 얻은 메타의 꼴이 맞지 않는다. default 로 defineScene 의 결과를 내보내는지 본다';
				failures.push({ scene: id, detail, cause: 'scene' });
			} else if (meta.id !== id) {
				failures.push({ scene: id, detail: `선언의 id 가 장면 폴더 이름과 다르다: ${meta.id}`, cause: 'scene' });
			} else {
				metas.set(id, meta);
			}
		}
	}
	if (failures.length > 0) return { ok: false, failures, metas };
	// 시작도 적지 못한 장면이 남았는데 실패한 장면이 없으면 평가 프로세스가 뜨지 못한 것이다
	const missing = ids.filter((id) => !metas.has(id));
	if (missing.length > 0) {
		const detail = '장면 메타를 평가하는 프로세스가 결과를 남기지 않았다';
		return { ok: false, metas, failures: missing.map((scene) => ({ scene, detail, cause: 'process' })) };
	}
	return ids.length > 0 || ran(result) ? { ok: true, metas } : { ok: false, metas, failures };
}
