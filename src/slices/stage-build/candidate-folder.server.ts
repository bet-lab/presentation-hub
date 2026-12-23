/** 검사 사본의 임시 폴더를 만들고 치운다. 강제 종료로 남은 사본은 만든 프로세스의 종료를 확인한 뒤에만 지운다. */
import { lstatSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs';
import { mkdtemp, readdir, realpath, rm } from 'node:fs/promises';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';

const OWNER = 'hub-owner.json';
const code = (error: unknown) => error instanceof Error && 'code' in error ? error.code : null;

/** 오류 문구에는 경로가 들 수 있어 서버 기록에는 종류만 남긴다. 시한을 넘긴 명령은 코드 없이 신호로 끝난다. */
export function failureKind(error: unknown): string {
	return String(code(error) ?? (error instanceof Error && 'signal' in error ? error.signal : null) ?? 'unknown');
}

/** 이름만 같거나 표식까지 복사한 폴더, 다른 사용자·기기·실행 환경의 폴더는 이 값을 다시 만들 수 없다. */
function proof(dir: string, pid: number): string | null {
	const info = lstatSync(dir, { bigint: true });
	if (!info.isDirectory() || (process.getuid && info.uid !== BigInt(process.getuid()))) return null;
	const namespace = process.platform === 'linux' ? readlinkSync('/proc/self/ns/pid') : '';
	return JSON.stringify([hostname(), namespace, pid, dir, ...[info.dev, info.ino, info.birthtimeNs].map(String)]);
}

/** PID가 재사용됐거나 권한 때문에 확인하지 못하면 끝났다고 보지 않는다. */
function ended(pid: number): boolean {
	if (!Number.isSafeInteger(pid) || pid > 0x7fffffff) return false;
	try {
		process.kill(pid, 0);
		return false;
	} catch (error) {
		return code(error) === 'ESRCH';
	}
}

/** 허브만 강제 종료되면 빌더는 잠시 더 돌며 캐시에 자기 PID를 단 입력 사본을 둔다. */
async function building(dir: string): Promise<boolean> {
	const names = await readdir(join(dir, 'cache')).catch((error: unknown) => {
		if (code(error) === 'ENOENT') return [];
		throw error;
	});
	return names.some((name) => {
		const pid = /^\.sources-([1-9]\d*)-/.exec(name)?.[1];
		return pid !== undefined && !ended(Number(pid));
	});
}

export async function openCandidateFolder(): Promise<string> {
	await sweepCandidateFolders();
	const dir = await mkdtemp(join(await realpath(tmpdir()), `ph-write-${process.pid}-`));
	try {
		writeFileSync(join(dir, OWNER), proof(dir, process.pid) ?? '', { flag: 'wx', mode: 0o600 });
		return dir;
	} catch (error) {
		await removeCandidateFolder(dir);
		throw error;
	}
}

/** 지우다 끊겨도 다음에 다시 찾도록 표식을 마지막에 지운다. */
export async function removeCandidateFolder(dir: string): Promise<void> {
	for (const name of await readdir(dir).catch(() => [])) {
		if (name !== OWNER) await rm(join(dir, name), { recursive: true, force: true });
	}
	await rm(dir, { recursive: true, force: true });
}

/** 회수는 검사나 시작을 막지 않는다. 확인하거나 지우지 못한 폴더는 그대로 두고 다음에 다시 본다. */
export async function sweepCandidateFolders(): Promise<void> {
	try {
		const root = await realpath(tmpdir());
		for (const name of await readdir(root)) {
			const pid = Number(/^ph-write-([1-9]\d*)-[a-zA-Z0-9]{6}$/.exec(name)?.[1]);
			if (!pid || !ended(pid)) continue;
			const dir = join(root, name);
			try {
				const expected = proof(dir, pid);
				if (expected === null || readFileSync(join(dir, OWNER), 'utf8') !== expected || await building(dir)) continue;
				await removeCandidateFolder(dir);
			} catch {
				// 다른 허브가 먼저 치웠거나 읽을 수 없는 폴더다.
			}
		}
	} catch (error) {
		console.warn('남은 검사 사본을 찾지 못했습니다.', code(error));
	}
}
