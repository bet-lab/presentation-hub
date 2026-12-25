import { constants } from 'node:os';

// 열린 파일 수, 메모리, 디스크, 프로세스 수, 입출력. 장면이나 커밋의 잘못이 아니라 이 기기의 그때 사정이다
const CODES = ['EMFILE', 'ENFILE', 'ENOMEM', 'ENOSPC', 'EDQUOT', 'EAGAIN', 'EIO'];
const errno: Record<string, number> = constants.errno;
// Node 는 「EMFILE: 」, Rolldown 은 「(os error 24)」 를 붙인다
const CODED = new RegExp(`\\b(?:${CODES.join('|')}): |\\(os error (?:${CODES.map((code) => errno[code]).join('|')})\\)`);
// Git 은 운영체제의 글만 적는다. 장면의 오류에는 부른 파일의 이름이나 장면이 던진 글로 같은 말이 들 수 있어 Git 의 실패에서만 본다
const WORDS = new RegExp([
	'too many open files', 'cannot allocate memory', 'out of memory', 'no space left on device', 'dis[ck] quota exceeded',
	'input/output error', 'resource temporarily unavailable'
].join('|'), 'i');

/**
 * 기기의 사정으로 실패했는가. 제한 시간에 끊기거나 신호로 죽은 명령도 그렇다. 같은 입력으로 다시 하면 될 수 있으므로,
 * 이런 실패를 장면의 잘못으로 세대에 적지 않는다.
 */
export function machineTrouble(error: unknown): boolean {
	if (typeof error === 'string') {
		// 오류가 옮겨 적은 소스 줄에 같은 글이 있을 수 있다. 번호 없는 줄에는 Rolldown 이 까닭을 적는다
		return CODED.test(error.split('\n').filter((line) => !/^\s*\d+\s*[│|]/.test(line)).join('\n'));
	}
	if (typeof error !== 'object' || error === null) return false;
	if ('code' in error && typeof error.code === 'string' && CODES.includes(error.code)) return true;
	// 자식 프로세스의 실패에는 부른 명령이 cmd 로 붙는다
	if ('cmd' in error && error instanceof Error && WORDS.test(error.message)) return true;
	if (('killed' in error && error.killed === true) || ('signal' in error && typeof error.signal === 'string')) return true;
	if ('errors' in error && Array.isArray(error.errors) && error.errors.some(machineTrouble)) return true;
	return 'message' in error && typeof error.message === 'string' && machineTrouble(error.message);
}

/** 기기의 사정으로 실패하면 한 번 더 한다. 또 그러면 그대로 던진다 */
export async function twice<T>(work: () => Promise<T>): Promise<T> {
	try {
		return await work();
	} catch (error) {
		if (!machineTrouble(error)) throw error;
		return work();
	}
}
