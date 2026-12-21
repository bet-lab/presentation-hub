/** 파일 검사가 공유하는 이름과 진단 위치. */
export const REASONS_PATH = 'library/reasons.json';

/** 발행할 때 파일 안의 키를 RFC 6901 포인터로 인용한다. */
export function pointer(path?: readonly { key: unknown }[]): string {
	return path?.map(({ key }) => '/' + String(key).replaceAll('~', '~0').replaceAll('/', '~1')).join('') ?? '';
}

/** 원문을 진단에 복사하지 않는다. path는 파일 안의 위치다. */
export function issue(file: string, path: string, rule: string, message: string) {
	return { file, path, rule, message };
}

/** 파일이 아닌 JSON 값으로 들어올 때도 JSON에서 나올 수 없는 값으로 편집을 통과시키지 않는다. */
export function jsonTree(raw: unknown, depth = 0): boolean {
	if (depth > 32) return false;
	if (raw === null || typeof raw === 'boolean') return true;
	if (typeof raw === 'string') return raw.isWellFormed();
	if (typeof raw === 'number') return Number.isFinite(raw);
	if (typeof raw !== 'object') return false;
	if (Array.isArray(raw)) {
		for (const value of raw) if (!jsonTree(value, depth + 1)) return false;
		return true;
	}
	const proto: unknown = Object.getPrototypeOf(raw);
	return (proto === Object.prototype || proto === null) &&
		Object.entries(raw).every(([name, value]) => name.isWellFormed() && jsonTree(value, depth + 1));
}
