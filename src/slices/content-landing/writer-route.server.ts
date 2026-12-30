/** 실제 Git이 고른 훅을 읽는다. 서버 쪽에는 훅을 실행하는 경로가 없다. */
import { createHash } from 'node:crypto';
import { accessSync, closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, readlinkSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { runGit } from '../../platform/git-runner.server.ts';
import { startupVolume, volume, VolumeUnavailable } from '../../platform/volume.server.ts';
import { recordedDevices, verifiedHookDevice } from './record-location.server.ts';

// 서버가 아닌 단독 진단·준비에서는 호출 시점의 환경을 쓴다. 서버에서는 값이 없는 경우도 시작 때 고정한다.
let serverProof: string | undefined;

/** 첫 Git 조회나 빌더 실행 전에 한 번 가져온다. 설정과 파일은 매번 이 값에 다시 대조한다. */
export function isolateWriterHookProof(building: boolean): void {
	if (!building) serverProof ??= process.env.HUB_WRITER_HOOK_PROOF ?? '';
	delete process.env.HUB_WRITER_HOOK_PROOF;
}

/** 상속한 Git 경로·설정은 제외하고 실제 워크트리에 적용되는 설정은 읽는다. */
export function writerEnvironment(): NodeJS.ProcessEnv {
	const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_') && key !== 'HUB_WRITER_HOOK_PROOF'));
	return { ...env, GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', GIT_NO_REPLACE_OBJECTS: '1' };
}

export async function writerGit(root: string, ...args: string[]): Promise<string> {
	const { stdout, stderr } = await runGit(['-C', root, ...args], { env: writerEnvironment(), timeout: 10_000 });
	if (stderr.length) throw new Error('Git 판독 경고');
	return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(stdout);
}

type GlobalHook = { entry: string; origin: string; version: string };
const custom = { message: '훅 경로가 하나의 전역 설정으로 확인되지 않습니다. core.hooksPath와 저장소별 전달 설정을 확인해 주세요.' };
const registration = { message: 'Git 설정에 pre-commit 훅이 따로 등록되었거나 실행 설정이 바뀌었습니다.' };
const unverified = { message: '전역 core.hooksPath의 pre-commit 전달을 확인하지 못했습니다. 관리자가 훅과 의존 파일을 검토하고 전달 진단 후 서버를 다시 시작해 주세요.' };

/**
 * 설정의 이름만으로 거절할 수 있는 것을 가린다. 따로 등록한 훅이 있을 때만 그 값을 읽는다. 받아들이면 core.hooksPath를 정한 범위와
 * 파일을, 정한 곳이 없으면 null을 답한다.
 */
export async function hookSource(root: string): Promise<{ source: string | null } | { message: string }> {
	const rows = (await writerGit(root, 'config', '--name-only', '--null', '--show-scope', '--show-origin', '--list')).split('\0');
	// 설정마다 범위, 파일, 이름이 차례로 온다
	const keys = rows.filter((_, i) => i % 3 === 2);
	if (keys.some((key) => /^hook\.pre-commit\./i.test(key))) return registration;
	if (keys.some((key) => /^hook\..*\.event$/.test(key))) {
		const events = await writerGit(root, 'config', '--null', '--get-regexp', '^hook\\..*\\.event$');
		if (events.split('\0').some((row) => row.endsWith('\npre-commit'))) return registration;
	}
	// 두 곳에서 정했거나 저장소별 전달 경로가 따로 있으면 전역 전달의 증거가 되지 않는다.
	const at = keys.indexOf('core.hookspath');
	if (at < 0) return { source: null };
	return keys.filter((key) => key.endsWith('hookspath')).length > 1 ? custom : { source: rows[at * 3] + ' ' + rows[at * 3 + 1] };
}

/** null은 Git 기본 경로다. */
export async function hookRoute(root: string): Promise<GlobalHook | { message: string } | null> {
	const found = await hookSource(root);
	if ('message' in found) return found;
	if (found.source === null) return null;
	// 서로의 답을 쓰지 않는 세 조회를 함께 한다. 모두 끝난 뒤 하나씩 읽을 때의 차례로 판단한다.
	const paths = writerGit(root, 'config', '--null', '--show-scope', '--show-origin', '--path', '--get-all', 'core.hooksPath');
	const used = writerGit(root, 'rev-parse', '--git-path', 'hooks/pre-commit');
	const version = writerGit(root, '--version');
	await Promise.allSettled([paths, used, version]);
	const [scope, origin, dir, end, extra] = (await paths).split('\0');
	if (scope !== 'global' || !origin.startsWith('file:') || !dir || !isAbsolute(dir) ||
		resolve(dir) !== dir || /[\r\n]/.test(dir) || end !== '' || extra !== undefined) return custom;
	const entry = join(dir, 'pre-commit');
	if (await used !== entry + '\n') return custom;
	return { entry, origin, version: await version };
}

/** 임시 폴더처럼 내용이 늘어나는 부모도 있다. 수정 시각 대신 생성 시각과 볼륨을 쓴다. 옛 진단은 당시 형식 그대로 다시 만든다. */
function location(path: string, legacy?: string) {
	const stat = lstatSync(path, { bigint: true });
	if (stat.uid !== 0n && Number(stat.uid) !== process.getuid?.()) throw new Error('훅 경로의 소유자를 확인할 수 없습니다.');
	if (stat.isDirectory() && (stat.mode & 0o022n) && !(stat.mode & 0o1000n)) throw new Error('공유 쓰기 경로입니다.');
	// /뿐 아니라 /private, /usr/local 등 시스템이 관리하는 부모의 생성 시각도 OS 갱신 때 달라진다.
	// 실제 훅·전달 파일과 사용자 폴더의 생성 시각은 그대로 본다.
	const system = startupVolume(stat.dev) && stat.uid === 0n && stat.isDirectory();
	const device = legacy === undefined ? volume(stat.dev) + (system ? '' : ':' + stat.birthtimeNs) :
		startupVolume(stat.dev) ? legacy : String(stat.dev);
	return [path, device, String(stat.ino), String(stat.mode), String(stat.uid), String(stat.gid)];
}

function parents(path: string, legacy?: string) {
	if (!isAbsolute(path) || resolve(path) !== path || /[\r\n]/.test(path) || realpathSync.native(dirname(path)) !== dirname(path)) {
		throw new Error('실제 경로가 아닙니다.');
	}
	const dirs = [];
	for (let dir = dirname(path); ; dir = dirname(dir)) {
		dirs.push(location(dir, legacy));
		if (dir === dirname(dir)) return dirs;
	}
}

/** 관리자가 지정한 일반 파일만 열고 경로 교체·다중 링크·실행 권한 변경도 구분한다. */
function fingerprint(path: string, legacy?: string) {
	const dirs = parents(path, legacy);
	const stat = lstatSync(path, { bigint: true });
	if (!stat.isFile() || stat.nlink !== 1n || stat.size > 1024 * 1024 || (stat.mode & 0o022n)) throw new Error('신뢰할 수 없는 훅 파일입니다.');
	const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	try {
		const opened = fstatSync(fd, { bigint: true });
		if (stat.dev !== opened.dev || stat.ino !== opened.ino || stat.ctimeNs !== opened.ctimeNs) throw new Error('훅 파일이 바뀌었습니다.');
		const digest = createHash('sha256').update(readFileSync(fd)).digest('hex');
		return [dirs, location(path, legacy), String(stat.ctimeNs), digest];
	} finally {
		closeSync(fd);
	}
}

/** 명시적으로 신뢰한 실행 파일과 전달 의존 파일을 서비스 환경에 고정한다. 설정 파일이나 콘텐츠에는 저장하지 않는다. */
export function hookProof(route: GlobalHook, files: string[]): string {
	return proofOf(route, files, process.platform === 'darwin' ? undefined : '');
}

function proofOf(route: GlobalHook, files: string[], legacy?: string): string {
	const { entry } = route;
	const dirs = parents(entry, legacy);
	if (!files.length || files.length > 32 || realpathSync.native(entry) !== files[0]) {
		throw new Error('전역 훅의 실제 경로가 다릅니다.');
	}
	const stat = lstatSync(entry, { bigint: true });
	const link = stat.isSymbolicLink() ? readlinkSync(entry) : null;
	if (link !== null && (isAbsolute(link) ? link : dirname(entry) + '/' + link) !== files[0]) throw new Error('간접 링크입니다.');
	accessSync(entry, constants.X_OK);
	const evidence = [legacy === undefined ? 2 : 1, process.getuid?.(), process.env.PATH, process.env.HOME, process.env.XDG_CONFIG_HOME,
		route, dirs, location(entry, legacy), String(stat.ctimeNs), link, files.map((file) => fingerprint(file, legacy))];
	const digest = createHash('sha256').update(JSON.stringify(evidence)).digest('hex');
	return Buffer.from(JSON.stringify([digest, ...files])).toString('base64url');
}

/**
 * 진단 결과는 관리자가 공급한 서비스 설정이다. 요청·작업 트리에서 경로를 받아 파일을 읽지 않는다. 훅과 의존 파일의 원문은 부르는
 * 순간에 읽으므로, 함께 돌린 다른 조회가 모두 끝난 뒤에 부른다.
 */
export function writerHookPath(route: Awaited<ReturnType<typeof hookRoute>>, commonDir: string, gitDir = commonDir): string | { message: string; volumePending?: true } {
	const proof = serverProof ?? process.env.HUB_WRITER_HOOK_PROOF;
	if (!route) return proof ? unverified : join(commonDir, 'hooks/pre-commit');
	if ('message' in route) return route;
	if (!proof) return unverified;
	try {
		const value: unknown = JSON.parse(Buffer.from(proof, 'base64url').toString('utf8'));
		if (Array.isArray(value) && value.every((item) => typeof item === 'string')) {
			const files = value.slice(1);
			const dev = lstatSync('/', { bigint: true }).dev;
			if (startupVolume(dev)) {
				if (proofOf(route, files, String(dev)) === proof) {
					verifiedHookDevice(commonDir, String(dev));
					return files[0];
				}
				const devices = recordedDevices(commonDir, gitDir);
				devices.delete(String(dev));
				for (const previous of devices) {
					if (proofOf(route, files, previous) !== proof) continue;
					verifiedHookDevice(commonDir, previous);
					return files[0];
				}
			}
			if (hookProof(route, files) === proof) return files[0];
		}
	} catch (error) {
		if (error instanceof VolumeUnavailable) return { message: error.message, volumePending: true };
		// 경로 또는 설정값, 훅 내용은 외부에 내보내지 않는다.
	}
	return unverified;
}
