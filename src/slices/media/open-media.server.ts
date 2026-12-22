/** 열린 문서가 늦게 읽을 기기 매체를 해시와 서버별 빈 폴더로 표시한다. 같은 Git 저장소의 다른 허브도 이 표식을 본다. */
import { lstatSync, mkdirSync, readdirSync, realpathSync, renameSync, rmdirSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { objectFile, objectsDir } from './homes.server.ts';
import { MediaHash } from './media-hash.values.ts';

const MARK = /^([0-9a-f]{64})(?:-([1-9]\d*))?$/;
const CLEANING = /^cleanup-([1-9]\d*)$/;
const openDir = (home: string) => join(home, 'open');

/** 확인할 수 없는 주인은 살아 있는 것으로 본다. */
function running(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return !(error instanceof Error && 'code' in error && error.code === 'ESRCH');
	}
}

const exists = (path: string) => lstatSync(path, { throwIfNoEntry: false }) !== undefined;

/** 링크를 따라가면 저장소 밖에 표식을 만들거나 그곳의 폴더를 지우게 된다. 상위까지 실제 폴더일 때만 쓴다. */
const isReal = (dir: string) => lstatSync(dir).isDirectory() && realpathSync.native(dir) === dir;
function checkDir(dir: string) {
	if (!isReal(dir)) throw new Error('열린 매체의 표식을 확인할 수 없다');
}

/** 없으면 만든다. 이미 있는 링크를 따라가지 않도록 상위 폴더를 먼저 확인하고 그 바로 아래에만 만든다. */
function openMarks(home: string): string {
	const dir = openDir(home);
	checkDir(home);
	if (!exists(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
	checkDir(dir);
	return dir;
}

/** 다른 허브가 지금 지우고 있는가. 정리하다 끝난 프로세스의 빈 표시만 치우고, 비어 있지 않으면 허브의 것이 아니므로 남긴다. */
function cleaningElsewhere(dir: string): boolean {
	checkDir(dir);
	for (const name of readdirSync(dir)) {
		const pid = Number(CLEANING.exec(name)?.[1] ?? process.pid);
		if (pid === process.pid) continue;
		if (running(pid)) return true;
		try {
			rmdirSync(join(dir, name));
		} catch {
			// 다른 허브가 먼저 치웠거나 허브가 만든 빈 폴더가 아니다. 주인이 끝났으므로 기다릴 까닭은 없다.
		}
	}
	return false;
}

/**
 * 이 서버가 도는 동안 남긴다. 기기 저장소에 없는 매체는 정리 대상이 아니므로 표시하지 않는다. 표식을 먼저 만들고 다른 허브의 삭제가
 * 끝나기를 기다리므로, 돌아온 뒤에 있는 파일은 지워지지 않는다. 멈춘 허브를 끝없이 기다리지는 않고 던진다. 링크로 이은 기기
 * 저장소는 어느 허브도 정리하지 않으므로 표시하지 않는다.
 */
export async function holdMedia(home: string, hashes: Iterable<string>) {
	const dir = openDir(home);
	let marked = false;
	for (const sha256 of new Set(hashes)) {
		const hash = MediaHash.parse(sha256);
		if (!(hash instanceof MediaHash) || !exists(objectFile(objectsDir(home), hash))) continue;
		if (!isReal(home)) return;
		openMarks(home);
		mkdirSync(join(dir, `${hash.hex}-${process.pid}`), { recursive: true, mode: 0o700 });
		marked = true;
	}
	for (let attempt = 0; marked && cleaningElsewhere(dir); attempt++) {
		if (attempt === 200) throw new Error('다른 허브의 매체 정리가 끝나지 않는다');
		await delay(10);
	}
}

/**
 * 지우는 중이라고 알린 뒤에 표식을 읽고, 쉬지 않고 지운다. 여는 쪽은 표식을 만든 뒤에 이 알림을 보므로 둘 가운데 하나는 반드시 상대를
 * 본다. 다른 허브도 지우고 있으면 이번 회차는 넘긴다.
 */
export function removeUnopened(home: string, before: number, remove: (held: Set<string>) => void) {
	const dir = openMarks(home);
	const claim = join(dir, `cleanup-${process.pid}`);
	mkdirSync(claim, { recursive: true, mode: 0o700 });
	try {
		if (cleaningElsewhere(dir)) throw new Error('다른 허브가 기기 매체를 정리하고 있다');
		const held = heldMedia(home, before);
		expireMarks(dir, before);
		remove(held);
	} finally {
		rmdirSync(claim);
	}
}

/**
 * 아직 지울 수 없는 매체의 해시. 문서를 닫았다는 통지가 없어 서버가 끝나도 탭은 남아 있을 수 있다. 오래 켜 둔 서버의 표식은 이미
 * 오래됐으므로, 서버가 끝난 것을 처음 확인한 때부터 보관 기한을 새로 센다.
 */
export function heldMedia(home: string, before: number): Set<string> {
	const dir = openDir(home);
	const held = new Set<string>();
	if (!exists(dir)) return held;
	checkDir(dir);
	for (const name of readdirSync(dir)) {
		const [, sha256, pid] = MARK.exec(name) ?? [];
		if (sha256 === undefined) continue;
		const mark = lstatSync(join(dir, name));
		if (!mark.isDirectory() || pid !== undefined || mark.mtimeMs >= before) held.add(sha256);
	}
	return held;
}

/** 끝난 서버의 표식은 지금부터 기한을 세게 바꾸고, 그 기한도 지난 표식은 지운다. */
function expireMarks(dir: string, before: number) {
	for (const name of readdirSync(dir)) {
		const [, sha256, pid] = MARK.exec(name) ?? [];
		if (sha256 === undefined) continue;
		const path = join(dir, name);
		const mark = lstatSync(path);
		if (!mark.isDirectory()) continue;
		if (pid === undefined) {
			if (mark.mtimeMs < before) rmdirSync(path);
		} else if (!running(Number(pid))) {
			const now = new Date();
			utimesSync(path, now, now);
			renameSync(path, join(dir, sha256));
		}
	}
}
