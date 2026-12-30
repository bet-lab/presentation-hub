/** Serve가 확인한 로그인은 이 기기의 비밀키로만 대조한다. 계정 번호는 표시용이며 쓰기 허가와 무관하다. */
import { createHmac, randomBytes } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync, writeFileSync, type BigIntStats } from 'node:fs';
import { isIP } from 'node:net';
import { basename, join } from 'node:path';
import { editorName } from './editor.server.ts';

/** 브라우저에 보낼 수 있는 두 칸뿐이다. 이름이 바뀌어도 같은 로그인은 같은 id를 쓴다. */
export type EditorAccount = { id: string; name: string };

const BYTES = 32;
type KeyAccess = 'read' | 'create';
type Refusal = 'unsafe-directory' | 'unsafe-file' | 'changed' | 'io';
const warned = new Set<Refusal>();

/** 로그인·경로·예외 원문은 남기지 않고, 사유별로 프로세스에서 한 번만 알린다. */
function refuse(reason: Refusal) {
	if (!warned.has(reason)) {
		warned.add(reason);
		console.warn('[editor-account] key refused: ' + reason);
	}
	return null;
}

/** 공용 관리 폴더마다 처음 확인한 파일을 기억한다. 그룹이 이름을 지우거나 옮겨도 실행 중에 새 키로 바꾸지 않는다. */
const known = new Map<string, string>();
// 생성 시각을 지원하지 않는 파일 시스템은 파일을 쓸 때 바뀌는 시각을 줄 수 있다.
const identity = (info: BigIntStats) => info.dev + ':' + info.ino;
const owned = (info: BigIntStats) => Number(info.uid) === process.getuid?.();
const safeFile = (info: BigIntStats, size: number) => info.isFile() && owned(info) && info.nlink === 1n &&
	(info.mode & 0o7777n) === 0o600n && info.size === BigInt(size);

function directory(path: string) {
	const info = lstatSync(path, { bigint: true });
	return info.isDirectory() && owned(info) && !(info.mode & 0o002n) && realpathSync.native(path) === path ? identity(info) : null;
}

/**
 * 그룹 쓰기가 열린 .git도 기존과 같은 한 이름을 쓴다. 새 파일은 배타적으로 열고, 소유자와 모드를 확인한 핸들로만 쓴다.
 * 이름이 다른 파일로 바뀌어도 그 파일을 덮어쓰지 않는다. 읽기 전후에는 실제 폴더와 열린 파일을 경로에 다시 대조한다.
 */
function privateKey(commonDir: string, access: KeyAccess): Buffer | null {
	const parent = basename(commonDir) === '.git' && directory(commonDir);
	if (!parent) return refuse('unsafe-directory');
	const path = join(commonDir, 'hub-editor.key');
	const entry = lstatSync(path, { bigint: true, throwIfNoEntry: false });
	const previous = known.get(commonDir);
	if (previous && (!entry || identity(entry) !== previous)) return refuse('changed');
	if (entry && !safeFile(entry, BYTES)) return refuse('unsafe-file');
	if (!entry && access === 'read') return null;

	const flags = entry ? constants.O_RDONLY : constants.O_RDWR | constants.O_CREAT | constants.O_EXCL;
	let fd: number;
	try {
		fd = openSync(path, flags | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600);
	} catch (error) {
		// 먼저 만든 프로세스의 파일도 처음부터 똑같이 확인한다.
		if (!entry && error instanceof Error && 'code' in error && error.code === 'EEXIST') return privateKey(commonDir, 'read');
		throw error;
	}
	try {
		const opened = fstatSync(fd, { bigint: true });
		const id = identity(opened);
		if (!safeFile(opened, entry ? BYTES : 0)) return refuse('unsafe-file');
		if ((entry && (identity(entry) !== id || entry.ctimeNs !== opened.ctimeNs)) ||
			directory(commonDir) !== parent || identity(lstatSync(path, { bigint: true })) !== id) return refuse('changed');
		const fresh = entry ? null : randomBytes(BYTES);
		if (fresh) writeFileSync(fd, fresh);
		const key = Buffer.alloc(BYTES);
		if (readSync(fd, key, 0, BYTES, 0) !== BYTES || (fresh && !fresh.equals(key))) return refuse('unsafe-file');
		const current = lstatSync(path, { bigint: true });
		if (!safeFile(current, BYTES) || identity(current) !== id || directory(commonDir) !== parent ||
			(entry && current.ctimeNs !== opened.ctimeNs)) return refuse('changed');
		known.set(commonDir, id);
		return key;
	} finally {
		closeSync(fd);
	}
}

/** ADR-0037의 Serve 경로에서 로그인과 전달 주소를 모두 받은 경우만 식별한다. 키가 안전하지 않으면 이름만 쓰던 동작을 유지한다. */
export function editorAccount(headers: Headers, commonDir?: string, access: KeyAccess = 'create'): EditorAccount | null {
	const login = headers.get('tailscale-user-login');
	if (!commonDir || !isIP(headers.get('x-forwarded-for') ?? '') || !login || login.length > 512 ||
		!/^[^,@\s\p{C}]+(?:@[^,@\s\p{C}]+)?$/u.test(login)) return null;
	const name = editorName(headers);
	if (!name) return null;
	try {
		const key = privateKey(commonDir, access);
		return key ? { id: createHmac('sha256', key).update(login).digest('hex'), name } : null;
	} catch {
		return refuse('io');
	}
}
