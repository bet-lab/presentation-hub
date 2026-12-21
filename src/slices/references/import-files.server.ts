/** 원본 앱과 판정 폴더는 읽기 전용이다. 저장 표시가 없어도 만들거나 고치지 않는다. */
import {
	closeSync, constants, fstatSync, lstatSync, openSync, readSync, readdirSync, realpathSync
} from 'node:fs';
import { join } from 'node:path';
import { legacyBoardKey, staticCatalog } from './import-static.server.ts';
import { decodeFile } from './files.wire.ts';
import { importRows, boardValue, type BoardMarks } from './import.wire.ts';

const textLimit = 16 * 1024 * 1024;

/** 원본의 상대 경로를 이름 단위로 확인한다. 중간 링크와 파일 이름 속 구분자를 따라가지 않는다. */
function locate(root: string, path: string) {
	let file = root;
	const parts = path.split('/');
	for (const [i, part] of parts.entries()) {
		if (!part || part === '.' || part === '..' || /[\\:\p{Cc}]/u.test(part)) throw new Error('원본의 상대 경로를 확인하세요.');
		file = join(file, part);
		const info = lstatSync(file, { throwIfNoEntry: false });
		if (!info) return undefined;
		if (info.isSymbolicLink() || (i < parts.length - 1 && !info.isDirectory())) {
			throw new Error('원본 경로에 링크나 잘못된 폴더가 있습니다.');
		}
		if (i === parts.length - 1) return { file, info };
	}
}

/** 읽기 전후의 파일과 연 핸들이 같은 일반 파일인지 확인한다. 크기가 바뀌면 그 입력을 버린다. */
export function readOriginal(root: string, path: string, limit = textLimit) {
	const target = locate(root, path);
	if (!target || !target.info.isFile() || target.info.size > limit) throw new Error('원본 파일이 없거나 크기 한도를 넘었습니다.');
	const fd = openSync(target.file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	try {
		const before = fstatSync(fd, { bigint: true });
		if (!before.isFile() || before.size > limit || realpathSync(target.file) !== target.file ||
			Number(before.dev) !== target.info.dev || Number(before.ino) !== target.info.ino) {
			throw new Error('원본 파일의 위치가 바뀌었습니다.');
		}
		const bytes = Buffer.alloc(Number(before.size));
		let offset = 0;
		while (offset < bytes.length) {
			const count = readSync(fd, bytes, offset, bytes.length - offset, null);
			if (!count) break;
			offset += count;
		}
		const after = fstatSync(fd, { bigint: true });
		if (offset !== bytes.length || after.size !== before.size || after.mtimeNs !== before.mtimeNs) {
			throw new Error('읽는 동안 원본 파일이 바뀌었습니다.');
		}
		return bytes;
	} finally {
		closeSync(fd);
	}
}

/** 지정한 두 뿌리 모두 있어야 한다. 잘못된 상태 경로를 판정이 없는 프로젝트로 간주하지 않는다. */
export function originalFolders(repo: string, state: string) {
	try {
		const root = realpathSync(repo);
		const boards = realpathSync(state);
		if (!lstatSync(boards).isDirectory()) throw new Error();
		const app = locate(root, 'spikes/landing-directions')?.file ?? root;
		const directory = locate(app, 'src/lib/library');
		if (!directory?.info.isDirectory()) throw new Error();
		return { app, boards, library: directory.file };
	} catch {
		throw new Error('원본 체크아웃과 상태 폴더의 위치를 확인하세요.');
	}
}

/** 코드 파일의 누적 크기와 문자 인코딩을 확인한 뒤 선언을 읽는다. */
export function readSourceRows(library: string) {
	let remaining = 32 * 1024 * 1024;
	const decoder = new TextDecoder('utf-8', { fatal: true });
	const raw = staticCatalog((file) => {
		const bytes = readOriginal(library, file, Math.min(textLimit, remaining));
		remaining -= bytes.length;
		return decoder.decode(bytes);
	});
	return importRows(raw);
}

/** 판정은 같은 파일에서 중복된 키가 하나라도 있으면 어느 쪽도 택하지 않는다. */
function readBoard(bytes: Uint8Array) {
	const decoded = decodeFile('board.json', bytes);
	if (!decoded.ok) throw new Error('원본 판정 파일의 JSON을 확인하세요.');
	return boardValue(decoded.value);
}

/** revs의 숫자는 문자열 정렬을 하지 않는다. 잘못된 최신 판에서 이전 판으로 되돌아가지 않는다. */
export function projectMarks(state: string, project: string, app: string): BoardMarks {
	const key = 'sites/' + project;
	const dir = locate(state, key);
	if (dir && !dir.info.isDirectory()) throw new Error('프로젝트 상태 폴더를 확인하세요.');
	if (dir && (locate(dir.file, 'board.json') || locate(dir.file, 'revs'))) return boardAt(dir.file);
	if (!locate(state, 'board.json') && !locate(state, 'revs')) return {};
	const script = readOriginal(app, 'serve/board-api.mjs');
	if (legacyBoardKey(new TextDecoder('utf-8', { fatal: true }).decode(script)) !== key) return {};
	return boardAt(state, key);
}

/** 프로젝트를 나누기 전 보드는 이동 표시가 있으면 이미 이전했으므로 다시 가져오지 않는다. */
function boardAt(root: string, legacy?: string): BoardMarks {
	const raw = locate(root, 'board.json') && readOriginal(root, 'board.json');
	if (raw && legacy) {
		const value = decodeFile('board.json', raw);
		if (value.ok && value.value && typeof value.value === 'object' && 'moved' in value.value &&
			value.value.moved === legacy + '/board.json') return {};
	}
	const old = raw && readBoard(raw);
	const revs = locate(root, 'revs');
	let latest = -1;
	if (revs) {
		for (const file of readdirSync(revs.file)) {
			const n = /^(0|[1-9]\d*)\.json$/.exec(file);
			if (n && Number.isSafeInteger(Number(n[1]))) latest = Math.max(latest, Number(n[1]));
		}
	}
	if (latest < 0) {
		if (!old) return {};
		if ('items' in old) return old.items;
		if (old.began === 'empty' && !locate(root, 'board-events.jsonl')?.info.size) return {};
		throw new Error('원본 판정의 최신 판이 없습니다.');
	}
	if (raw && old && 'rev' in old && !raw.equals(readOriginal(root, 'revs/' + old.rev + '.json'))) {
		throw new Error('이전 판정 파일과 판 기록이 다릅니다.');
	}
	const current = readBoard(readOriginal(root, 'revs/' + latest + '.json'));
	if (!('rev' in current) || current.rev !== latest) throw new Error('원본 판정의 판 번호가 다릅니다.');
	return current.items;
}
