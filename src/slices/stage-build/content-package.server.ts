import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { machineTrouble } from './machine-trouble.server.ts';
import { ContentDeclaresHubPackage, InstallFailed, InstallNetworkFailure, MachineFailure } from './build.model.ts';
import { ContentPackageFile, Detail, PackageName } from './generation.values.ts';

// 내용 폴더는 제 package.json 과 잠금 파일을 가진 패키지다(설계 7.2절). 두 파일의 이름과 어느 해시에 드는지는
// generation.values.ts 의 ContentPackageFile 한 곳에 있다.

const HUB_PACKAGES = ['svelte', '@presentation-hub/scene-kit'];
const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];
// 설치를 마친 ContentPackageFile.INSTALL_INPUTS 의 해시. node_modules 안에 두어 내용 폴더에 다른 파일을 만들지 않는다
const INSTALL_MARK = join('node_modules', '.hub-install-hash');
// 실패한 설치의 출력 가운데 오류에 실을 끝부분
const DETAIL_LIMIT = 4000;

const readOrNull = async (path: string): Promise<Buffer | null> => {
	try {
		return await readFile(path);
	} catch (error) {
		if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null;
		throw error;
	}
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

/** svelte 와 scene-kit 은 허브의 것 하나로 푼다. 내용 package.json 이 이 둘을 적으면 거절한다. */
export async function checkContentPackage(contentRoot: string): Promise<(ContentDeclaresHubPackage | InstallFailed)[]> {
	const bytes = await readOrNull(join(contentRoot, ContentPackageFile.MANIFEST.name));
	if (bytes === null) return [new InstallFailed(Detail.of('내용 폴더에 package.json 이 없다.'))];
	let pkg: unknown;
	try {
		pkg = JSON.parse(bytes.toString('utf8'));
	} catch {
		return [new InstallFailed(Detail.of('내용 폴더의 package.json 을 JSON 으로 읽지 못했다'))];
	}
	if (!isRecord(pkg)) return [new InstallFailed(Detail.of('내용 폴더의 package.json 이 객체가 아니다'))];
	const declared = new Set<string>();
	for (const field of DEPENDENCY_FIELDS) {
		const deps = pkg[field];
		if (!isRecord(deps)) continue;
		for (const name of HUB_PACKAGES) if (name in deps) declared.add(name);
	}
	return [...declared].map((name) => new ContentDeclaresHubPackage(PackageName.of(name)));
}

// 설치 명령. 빌더는 패키지가 실제로 <내용 폴더>/node_modules 아래에 있다고 보고 풀린 실제 경로를 견준다.
// pnpm 의 전역 가상 저장소나 node_modules 밖의 가상 저장소를 쓰면 패키지가 그 밖에 놓여 모든 맨 이름 import 가 거절되므로,
// 사용자 설정(환경 변수 포함)과 무관하게 둘을 끈다. 가상 저장소의 자리는 --dir 이 아니라 작업 폴더 기준이라 절대 경로로 준다.
// 다른 방식으로 깔린 node_modules 는 pnpm 이 지우기 전에 확인을 묻는다. 빌더에는 터미널이 없어 묻지 않고 지우게 한다.
const installArgs = (dir: string, isolated: boolean): string[] => [
	'install',
	// 검사할 커밋의 설치 스크립트·pnpm 훅이 풀어 놓은 파일을 다시 쓰지 못하게 한다.
	...(isolated ? ['--ignore-scripts', '--ignore-pnpmfile'] : []),
	'--frozen-lockfile',
	'--ignore-workspace',
	'--config.enable-global-virtual-store=false',
	`--virtual-store-dir=${join(dir, 'node_modules', '.pnpm')}`,
	'--config.confirm-modules-purge=false',
	'--dir',
	dir
];

// 표식에는 설치 방식의 판도 넣는다. 방식이 바뀌면 앞 방식으로 깐 node_modules 를 다시 깐다
const INSTALL_LAYOUT = 'layout:local-virtual-store';

/**
 * package.json 에 적은 패키지 이름. 장면은 여기 적은 패키지만 맨 이름으로 부른다(설계 7.2절 규칙 2).
 * 읽지 못하면 빈 목록이다(내용 폴더라면 앞의 검사가 이미 거절했다).
 */
export async function declaredPackages(packageDir: string): Promise<string[]> {
	const bytes = await readOrNull(join(packageDir, 'package.json'));
	if (bytes === null) return [];
	let pkg: unknown;
	try {
		pkg = JSON.parse(bytes.toString('utf8'));
	} catch {
		return [];
	}
	if (!isRecord(pkg)) return [];
	const names = new Set<string>();
	for (const field of DEPENDENCY_FIELDS) {
		const deps = pkg[field];
		if (isRecord(deps)) for (const name of Object.keys(deps)) names.add(name);
	}
	return [...names].sort();
}

/** 설치 해시에 넣는 파일 하나. 없는 파일은 bytes 가 null 이다 */
export type InstallInput = { name: string; bytes: Uint8Array | null };

/** ContentPackageFile.INSTALL_INPUTS 를 그 차례대로 읽는다 */
export async function installInputs(read: (name: string) => Promise<Uint8Array | null>): Promise<InstallInput[]> {
	const inputs: InstallInput[] = [];
	for (const file of ContentPackageFile.INSTALL_INPUTS) inputs.push({ name: file.name, bytes: await read(file.name) });
	return inputs;
}

/**
 * 설치 표식의 해시. 설치 방식의 판과, 받은 파일마다 이름·길이·바이트를 받은 차례대로 넣는다.
 * 길이를 함께 넣으므로 파일의 경계가 옮겨 가도 해시가 다르고, 없는 파일과 빈 파일도 다르다.
 */
export function installHash(inputs: readonly InstallInput[]): string {
	const hash = createHash('sha256').update(`${INSTALL_LAYOUT}\0`);
	for (const input of inputs) {
		hash.update(`${input.name}\0${input.bytes === null ? 'absent' : input.bytes.length}\0`);
		if (input.bytes !== null) hash.update(input.bytes);
	}
	return hash.digest('hex');
}

// 설치의 출력은 기록처(빌더 프로세스에서는 표준 오류)로 잇는다. 빌더의 표준 출력에는 답 한 줄만 쓴다.
// 실패의 까닭에 싣도록 끝부분을 남긴다.
const install = (dir: string, log: (text: string) => void, isolated: boolean): Promise<{ code: number | null; tail: string }> =>
	new Promise((resolve) => {
		const child = spawn('pnpm', installArgs(dir, isolated), {
			stdio: ['ignore', 'pipe', 'pipe']
		});
		let tail = '';
		const keep = (chunk: Buffer): void => {
			log(chunk.toString('utf8'));
			tail = (tail + chunk.toString('utf8')).slice(-DETAIL_LIMIT);
		};
		child.stdout.on('data', keep);
		child.stderr.on('data', keep);
		child.on('error', (error) => resolve({ code: null, tail: error.message }));
		child.on('close', (code) => resolve({ code, tail }));
	});

const isMarked = async (mark: string, wanted: string): Promise<boolean> =>
	(await readOrNull(mark))?.toString('utf8').trim() === wanted;

/** 지금 패키지 선언과 잠금 파일대로 이미 설치했는가. 그러면 빌드가 내용 폴더에 쓰지 않는다 */
export const isInstalled = async (contentRoot: string): Promise<boolean> =>
	isMarked(join(contentRoot, INSTALL_MARK), installHash(await installInputs((name) => readOrNull(join(contentRoot, name)))));

// 잠금 파일 불일치나 없는 패키지 등 내용 오류는 제외하고 전송 자체가 끊긴 진단만 받는다.
const network = /\b(?:ERR_PNPM_)?(?:META_FETCH_FAIL|FETCH_FAIL|EAI_AGAIN|ENOTFOUND|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|ERR_SOCKET_TIMEOUT|FETCH_(?:408|429|5\d\d))\b/;

/**
 * 설치 해시에 드는 파일(package.json, 잠금 파일)이 지난 설치 뒤로 바뀌었으면 잠금 파일대로 다시 설치한다. 설치 표식이 맞으면 건너뛴다.
 * 표식은 그 파일들을 합친 해시라서, 잠금 파일은 그대로 두고 package.json 만 고쳐도 다시 설치해 어긋남이 드러난다.
 */
export async function ensureInstalled(
	contentRoot: string, snapshot: string, log: (text: string) => void, isolated = false
): Promise<InstallFailed | MachineFailure | null> {
	const pkg = await readOrNull(join(snapshot, ContentPackageFile.MANIFEST.name));
	if (pkg === null) return new InstallFailed(Detail.of('내용 폴더에 package.json 이 없다.'));
	const wanted = installHash(await installInputs((name) => readOrNull(join(snapshot, name))));
	const mark = join(contentRoot, INSTALL_MARK);
	if (await isMarked(mark, wanted)) return null;

	// 설치가 도중에 실패하면 node_modules 가 어느 쪽과도 맞지 않을 수 있다. 표식을 먼저 지워 다음 빌드가 다시 설치하게 한다
	await rm(mark, { force: true });
	const result = await install(contentRoot, log, isolated);
	if (result.code === null || (result.code !== 0 && machineTrouble(result.tail))) {
		return new MachineFailure(Detail.of('기기의 사정으로 의존성 설치를 마치지 못했다.'));
	}
	if (result.code !== 0 && network.test(result.tail)) {
		return new InstallNetworkFailure(Detail.of('의존성을 내려받는 중 연결이 끊겼다.'));
	}
	if (result.code !== 0) {
		return new InstallFailed(
			Detail.of(`내용 폴더의 의존성을 잠금 파일대로 설치하지 못했다(종료 코드 ${result.code}).\n${result.tail.trim()}`)
		);
	}
	// pnpm 은 실제 내용 폴더에 설치한다. 도중에 입력이 바뀌었으면 표식을 남기지 않고 다음 빌드에서 다시 설치한다.
	if (installHash(await installInputs((name) => readOrNull(join(contentRoot, name)))) !== wanted) {
		return new InstallFailed(Detail.of('설치하는 동안 패키지 선언이나 잠금 파일이 바뀌었다.'));
	}
	// 의존성이 없는 내용은 설치가 node_modules 를 만들지 않을 수 있다
	await mkdir(join(contentRoot, 'node_modules'), { recursive: true });
	await writeFile(mark, `${wanted}\n`);
	return null;
}
