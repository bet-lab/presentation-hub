import { spawn } from 'node:child_process';
import { mkdtemp, readdir, readFile, realpath, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hubRootFrom } from '../../platform/settings.server.ts';
import { buildGeneration } from './builder.server.ts';
import {
	BuildFailed,
	BuildPassed,
	NoSceneSources,
	OutsideContentFolder,
	TsconfigMissing,
	TypesFailed,
	TypesPassed,
	type BuildStep,
	type TypeStep
} from './content-check.model.ts';
import { Detail, FsPath, InvalidPath, SceneName } from './generation.values.ts';
import type { ListScenes, ThemeContractJson } from './ports.ts';

// 내용 폴더에서 돌리는 검사(.hub/check). 허브의 빌더로 그 폴더를 빌드하고(금지한 API, import 규칙, 컴파일),
// 그 폴더의 tsconfig.json 으로 허브의 svelte-check 를 돌린다. 3단계의 hub check 가 이것을 대신한다.
// 허브는 이 모듈의 링크를 푼 자리에서 찾고, 검사할 내용 폴더는 작업 폴더다. 환경 변수로 허브를 찾지 않는다.

const TSCONFIG = 'tsconfig.json';
const SCENES = 'scenes';

/** join·realpath 를 거친 경로라 늘 절대 경로다. 아니면 결함이다 */
const fsPath = (raw: string): FsPath => {
	const path = FsPath.parse(raw);
	if (path instanceof InvalidPath) throw new Error(`절대 경로가 아니다: ${raw}`);
	return path;
};

const say = (line: string): void => {
	process.stdout.write(`${line}\n`);
};

/** 작업 폴더의 .hub/check 가 이 모듈로 가면 그 폴더의 실제 경로, 아니면 OutsideContentFolder */
async function contentFolderOf(cwd: string, self: string): Promise<string | OutsideContentFolder> {
	const real = await realpath(cwd);
	const linked = await realpath(join(real, '.hub', 'check')).catch(() => null);
	return linked !== null && linked === (await realpath(self)) ? real : new OutsideContentFolder(fsPath(real));
}

/**
 * 허브의 빌더로 내용 폴더를 빌드한다. 세대는 이번 검사만의 임시 캐시에 쓰고 끝나면 지운다.
 * 설치와 Vite 의 기록은 표준 오류로 간다. 세대 빌드는 테마 정적 검사에 걸린 테마를 빼고 성공하지만, 이 검사는 그것도
 * 실패로 센다(작성자가 고칠 것이다).
 */
async function buildStep(
	hubRoot: string,
	contentRoot: string,
	listScenes: ListScenes,
	themeContract: ThemeContractJson
): Promise<BuildStep> {
	const cacheDir = await mkdtemp(join(await realpath(tmpdir()), 'ph-check-'));
	try {
		const result = await buildGeneration({ hubRoot, contentRoot, cacheDir }, listScenes, themeContract);
		if (result.ok && result.themeErrors.length > 0) {
			return new BuildFailed(result.themeErrors.map((e) => Detail.of(`[${e.rule}] 테마 ${e.theme}: ${e.message}`)));
		}
		if (result.ok) return new BuildPassed(Object.keys(result.manifest.scenes).map((id) => SceneName.of(id)));
		return new BuildFailed(
			result.errors.map((e) => Detail.of(`[${e.rule}]${e.scene === null ? '' : ` ${e.scene}:`} ${e.message}`))
		);
	} finally {
		await rm(cacheDir, { recursive: true, force: true });
	}
}

/** 허브에 깔린 svelte-check 의 실행 파일. 그 package.json 의 bin 에서 읽는다 */
async function svelteCheckBin(hubRoot: string): Promise<string> {
	const dir = join(hubRoot, 'node_modules', 'svelte-check');
	const pkg: unknown = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'));
	const bin = typeof pkg === 'object' && pkg !== null && 'bin' in pkg ? pkg.bin : null;
	const named = typeof bin === 'object' && bin !== null && 'svelte-check' in bin ? bin['svelte-check'] : null;
	const file = typeof bin === 'string' ? bin : named;
	if (typeof file !== 'string') throw new Error('허브의 svelte-check 에서 실행 파일을 찾지 못했다');
	return join(dir, file);
}

/** 스킬의 tsconfig.json 이 include 로 고르는 파일 이름(.ts·.svelte) */
const isSceneSource = (name: string): boolean => name.endsWith('.ts') || name.endsWith('.svelte');

/** 빌더처럼 . 으로 시작하는 것과 설치 폴더는 보지 않는다 */
const isSkipped = (name: string): boolean => name.startsWith('.') || name === 'node_modules';

/**
 * dir 아래에 타입 검사할 장면 파일이 하나라도 있는지 본다. 하나도 없으면 svelte-check 가 입력 없음(TS18003)으로
 * 실패하므로 돌리지 않는다. 폴더로 가는 링크는 따라 들어가지 않고 있을 수 있는 것으로 센다. 검사를 건너뛰는 쪽으로 틀리지 않게 한다
 */
async function hasSceneSources(dir: string): Promise<boolean> {
	// scenes/ 가 없으면 볼 것이 없다. 읽지 못하는 다른 까닭은 그대로 던진다
	const entries = await readdir(dir, { withFileTypes: true }).catch((error: unknown) => {
		if (error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return [];
		throw error;
	});
	for (const entry of entries) {
		if (isSkipped(entry.name)) continue;
		const path = join(dir, entry.name);
		if (entry.isDirectory()) {
			if (await hasSceneSources(path)) return true;
			continue;
		}
		if (isSceneSource(entry.name)) return true;
		if (entry.isSymbolicLink() && (await stat(path).catch(() => null))?.isDirectory() === true) return true;
	}
	return false;
}

/** 내용 폴더의 tsconfig.json 으로 svelte-check 를 돌린다. 출력은 그대로 화면에 낸다 */
async function typeStep(hubRoot: string, contentRoot: string): Promise<TypeStep> {
	const tsconfig = join(contentRoot, TSCONFIG);
	if ((await stat(tsconfig).catch(() => null))?.isFile() !== true) return new TsconfigMissing(fsPath(tsconfig));
	if (!(await hasSceneSources(join(contentRoot, SCENES)))) return new NoSceneSources();
	const bin = await svelteCheckBin(hubRoot);
	const args = [bin, '--workspace', contentRoot, '--tsconfig', tsconfig, '--output', 'human'];
	const code = await new Promise<number | null>((resolve, reject) => {
		const child = spawn(process.execPath, args, { cwd: contentRoot, stdio: ['ignore', 'inherit', 'inherit'] });
		child.on('error', reject);
		child.on('close', resolve);
	});
	return code === 0 ? new TypesPassed() : new TypesFailed();
}

/** 빌드 갈래의 결과를 알린다. 통과면 true */
function reportBuild(step: BuildStep): boolean {
	if (step instanceof BuildPassed) {
		say(`빌드 검사: 통과(허브의 장면까지 ${step.scenes.length}개)`);
		return true;
	}
	if (step instanceof BuildFailed) {
		for (const line of step.lines) say(line.text);
		say(`빌드 검사: 실패(거절 ${step.lines.length}건)`);
		return false;
	}
	const unreachable: never = step;
	return unreachable;
}

/** 타입 갈래의 결과를 알린다. 통과면 true */
function reportTypes(step: TypeStep): boolean {
	if (step instanceof TypesPassed) {
		say('타입 검사: 통과');
		return true;
	}
	if (step instanceof TypesFailed) {
		say('타입 검사: 실패');
		return false;
	}
	if (step instanceof TsconfigMissing) {
		say(`타입 검사: 실패. ${TSCONFIG} 이 없다(스킬 presentation-hub-authoring-scenes 의 꼴로 만든다): ${step.file.text}`);
		return false;
	}
	if (step instanceof NoSceneSources) {
		say('타입 검사: 검사할 장면 파일이 없다');
		return true;
	}
	const unreachable: never = step;
	return unreachable;
}

/**
 * .hub/check 의 본체. moduleUrl 은 빌드한 content-check.js 의 주소이고 cwd 는 내용 폴더다. 테마 계약은 배선이 scene-kit 에서 읽어 넘긴다.
 * 빌드와 타입 검사를 둘 다 돌려 결과를 모두 알린다. 종료 코드를 돌려준다(0 통과, 1 실패, 2 내용 폴더 밖).
 */
export async function contentCheckMain(
	moduleUrl: string,
	cwd: string,
	listScenes: ListScenes,
	themeContract: ThemeContractJson
): Promise<number> {
	const self = fileURLToPath(moduleUrl);
	const contentRoot = await contentFolderOf(cwd, self);
	if (contentRoot instanceof OutsideContentFolder) {
		process.stderr.write(
			`내용 폴더(.hub/check 가 이 검사를 가리키는 폴더)에서 ./.hub/check 로 돌린다: ${contentRoot.cwd.text}\n`
		);
		return 2;
	}
	const hubRoot = hubRootFrom(self);
	const built = reportBuild(await buildStep(hubRoot, contentRoot, listScenes, themeContract));
	const typed = reportTypes(await typeStep(hubRoot, contentRoot));
	const passed = built && typed;
	say(passed ? '.hub/check: 통과' : '.hub/check: 실패');
	return passed ? 0 : 1;
}
