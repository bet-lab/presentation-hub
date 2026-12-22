import { realpathSync, statSync } from 'node:fs';
import { isDescendant } from '../../platform/real-path.server.ts';

/** 저장·이름 변경 중 사라진 경로는 없는 것으로 읽는다. 다른 오류는 감시가 복구를 추적한다. */
export function present<T>(read: () => T): T | undefined {
	try {
		return read();
	} catch (error) {
		if (error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return;
		throw error;
	}
}

/** 비동기 realpath로 매체를 찾을 때와 같이 운영체제가 모든 링크와 ..를 풀게 한다. */
export const realPath = (path: string) => present(() => realpathSync.native(path));

/** 원래 시각으로 되돌린 저장도 가리기 위해 ctime을 함께 본다. */
export function stamp(path: string, fileOnly = false): string | undefined {
	const s = present(() => statSync(path, { bigint: true, throwIfNoEntry: false }));
	if (s && (!fileOnly || s.isFile())) return `${s.dev}:${s.ino}:${s.mode}:${s.size}:${s.mtimeNs}:${s.ctimeNs}`;
}

/** objects는 실제 경로다. 끝 파일이 같아도 그 뿌리 밖으로 옮기면 매체를 내줄 수 없다. */
export function objectStamp(objects: string, path: string): string | undefined {
	const file = realPath(path);
	if (file && isDescendant(objects, file)) return stamp(file, true);
}
