/** 개인 이름이 남지 않은 예전 요청에 한해 이 저장소 소유자가 지정한 이름을 읽는다. */
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync, type BigIntStats } from 'node:fs';
import { basename, join } from 'node:path';
import { decode } from './write-request.server.ts';
import { uniqueLibraryFields } from './write-request.wire.ts';

const LIMIT = 64n * 1024n;

/** 실제 공용 관리 폴더인지 확인한다. 그룹 공유는 저장소 키와 같은 조건에서 허용한다. */
function directory(path: string) {
	const info = lstatSync(path, { bigint: true });
	return info.isDirectory() && Number(info.uid) === process.getuid?.() && !(info.mode & 0o002n) &&
		basename(path) === '.git' && realpathSync.native(path) === path ? info.dev + ':' + info.ino : null;
}

/** 파일이 교체되거나 읽는 사이 내용·권한이 바뀌면 지정 전체를 버린다. */
function sameFile(before: BigIntStats, current: BigIntStats) {
	return current.isFile() && current.nlink === 1n && Number(current.uid) === process.getuid?.() &&
		(current.mode & 0o7777n) === 0o600n && before.dev === current.dev && before.ino === current.ino &&
		before.ctimeNs === current.ctimeNs && before.size === current.size;
}

/** 파일을 만들지 않고 열어 확인한 크기까지만 읽는다. 파일 시스템 오류는 호출자가 빈 지정으로 처리한다. */
function read(commonDir: string) {
	const parent = directory(commonDir);
	if (!parent) return null;
	const path = join(commonDir, 'hub-legacy-requesters.json');
	const entry = lstatSync(path, { bigint: true, throwIfNoEntry: false });
	if (!entry?.isFile() || entry.size > LIMIT) return null;
	const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	try {
		if (!sameFile(entry, fstatSync(fd, { bigint: true })) || directory(commonDir) !== parent) return null;
		const bytes = Buffer.alloc(Number(entry.size));
		if (readSync(fd, bytes) !== bytes.length || !sameFile(entry, lstatSync(path, { bigint: true })) ||
			directory(commonDir) !== parent) return null;
		return decode(bytes);
	} finally {
		closeSync(fd);
	}
}

/** 커밋과 요청의 원래 번호를 정확히 대조한다. 배열이나 상속된 값은 읽지 않는다. */
function field(value: unknown, key: string): unknown {
	return value && typeof value === 'object' && !Array.isArray(value) && Object.hasOwn(value, key) ? Reflect.get(value, key) : null;
}

/** 중복 키·손상·권한 오류는 지정 없음으로 처리해 다른 요청의 Git 기록과 편집 이력을 보존한다. */
function load(commonDir: string): unknown {
	try {
		const text = read(commonDir);
		return text && uniqueLibraryFields(text) ? JSON.parse(text) : null;
	} catch {
		return null;
	}
}

/** 첫 대조 때만 파일을 읽고, 잘못된 이름은 그 건만 건너뛴다. */
export function legacyAssignments(commonDir: string) {
	let data: unknown;
	return (commit: string, id: string) => {
		if (data === undefined) data = load(commonDir);
		const name = field(field(data, commit), id);
		return typeof name === 'string' ? name : null;
	};
}
