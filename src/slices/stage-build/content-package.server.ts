import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ContentDeclaresHubPackage, InstallFailed } from './build.model.ts';
import { Detail, PackageName } from './generation.values.ts';

// 내용 폴더는 제 package.json 과 잠금 파일을 가진 패키지다(설계 7.2절).

const HUB_PACKAGES = ['svelte', '@presentation-hub/scene-kit'];
const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];
const LOCKFILE = 'pnpm-lock.yaml';
// 설치를 마친 package.json 과 잠금 파일의 해시. node_modules 안에 두어 내용 폴더에 다른 파일을 만들지 않는다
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
	const bytes = await readOrNull(join(contentRoot, 'package.json'));
	if (bytes === null) return [new InstallFailed(Detail.of(`내용 폴더에 package.json 이 없다: ${contentRoot}`))];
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

const installHash = (pkg: Buffer, lock: Buffer | null): string =>
	createHash('sha256')
		.update(pkg)
		.update('\0')
		.update(lock ?? 'no-lockfile')
		.digest('hex');

// 설치의 출력은 기록처(빌더 프로세스에서는 표준 오류)로 잇는다. 빌더의 표준 출력에는 답 한 줄만 쓴다.
// 실패의 까닭에 싣도록 끝부분을 남긴다.
const install = (dir: string, log: (text: string) => void): Promise<{ code: number | null; tail: string }> =>
	new Promise((resolve) => {
		const child = spawn('pnpm', ['install', '--frozen-lockfile', '--ignore-workspace', '--dir', dir], {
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

/**
 * package.json 이나 잠금 파일이 지난 설치 뒤로 바뀌었으면 잠금 파일대로 다시 설치한다. 설치 표식이 맞으면 건너뛴다.
 * 표식은 두 파일을 합친 해시라서, 잠금 파일은 그대로 두고 package.json 만 고쳐도 다시 설치해 어긋남이 드러난다.
 */
export async function ensureInstalled(contentRoot: string, log: (text: string) => void): Promise<InstallFailed | null> {
	const pkg = await readOrNull(join(contentRoot, 'package.json'));
	if (pkg === null) return new InstallFailed(Detail.of(`내용 폴더에 package.json 이 없다: ${contentRoot}`));
	const lock = await readOrNull(join(contentRoot, LOCKFILE));
	const wanted = installHash(pkg, lock);
	const mark = join(contentRoot, INSTALL_MARK);
	const done = await readOrNull(mark);
	if (done !== null && done.toString('utf8').trim() === wanted) return null;

	// 설치가 도중에 실패하면 node_modules 가 어느 쪽과도 맞지 않을 수 있다. 표식을 먼저 지워 다음 빌드가 다시 설치하게 한다
	await rm(mark, { force: true });
	const result = await install(contentRoot, log);
	if (result.code !== 0) {
		return new InstallFailed(
			Detail.of(`내용 폴더의 의존성을 잠금 파일대로 설치하지 못했다(종료 코드 ${result.code}).\n${result.tail.trim()}`)
		);
	}
	// 의존성이 없는 내용은 설치가 node_modules 를 만들지 않을 수 있다
	await mkdir(join(contentRoot, 'node_modules'), { recursive: true });
	await writeFile(mark, `${wanted}\n`);
	return null;
}
