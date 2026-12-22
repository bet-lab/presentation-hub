/** 열린 문서가 늦게 읽을 기기 매체를 해시와 서버별 빈 폴더로 표시한다. 같은 Git 저장소의 다른 허브도 이 표식을 본다. */
import { lstatSync, mkdirSync, readdirSync, renameSync, rmdirSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { objectFile, objectsDir } from './homes.server.ts';
import { MediaHash } from './media-hash.values.ts';

const MARK = /^([0-9a-f]{64})(?:-([1-9]\d*))?$/;
const openDir = (home: string) => join(home, 'open');

/** 이 서버가 도는 동안 남긴다. 기기 저장소에 없는 매체는 정리 대상이 아니므로 표시하지 않는다. */
export function holdMedia(home: string, hashes: Iterable<string>) {
	for (const sha256 of new Set(hashes)) {
		const hash = MediaHash.parse(sha256);
		if (!(hash instanceof MediaHash) || !lstatSync(objectFile(objectsDir(home), hash), { throwIfNoEntry: false })) continue;
		mkdirSync(join(openDir(home), `${hash.hex}-${process.pid}`), { recursive: true, mode: 0o700 });
	}
}

/** 확인할 수 없는 주인은 살아 있는 것으로 본다. */
function running(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return !(error instanceof Error && 'code' in error && error.code === 'ESRCH');
	}
}

/**
 * 아직 지울 수 없는 매체의 해시. 문서를 닫았다는 통지가 없어 서버가 끝나도 탭은 남아 있을 수 있다. 오래 켜 둔 서버의 표식은 이미
 * 오래됐으므로, 서버가 끝난 것을 처음 확인한 때부터 보관 기한을 새로 센다.
 */
export function heldMedia(home: string, before: number): Set<string> {
	const dir = openDir(home);
	const held = new Set<string>();
	const info = lstatSync(dir, { throwIfNoEntry: false });
	if (!info) return held;
	if (!info.isDirectory()) throw new Error('열린 매체의 표식을 확인할 수 없다');
	for (const name of readdirSync(dir)) {
		const [, sha256, pid] = MARK.exec(name) ?? [];
		if (sha256 === undefined) continue;
		const path = join(dir, name);
		const mark = lstatSync(path);
		if (mark.isDirectory() && pid === undefined && mark.mtimeMs < before) {
			rmdirSync(path);
			continue;
		}
		held.add(sha256);
		if (!mark.isDirectory() || pid === undefined || running(Number(pid))) continue;
		const now = new Date();
		utimesSync(path, now, now);
		renameSync(path, join(dir, sha256));
	}
	return held;
}
