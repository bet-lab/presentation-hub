// iframe 의 문서가 새 문서로 넘어가는 순간에 그 문서를 읽으면(frame.evaluate) 「Execution context was destroyed」로 던진다. 넘어가기를
// 기다리며 거듭 읽는 시험(expect.poll)은 그 오류를 「아직」이라는 값으로 바꿔 다시 묻게 한다.

/** 문서가 새 문서로 넘어가 읽을 문서가 없는 동안 unlessNavigating 이 돌려주는 값. 「아직」이므로 poll 이 다시 묻는다 */
export const NAVIGATING = '새 문서로 넘어가는 중';

/**
 * read 가 읽은 값을 돌려준다. 읽는 사이 문서가 새 문서로 넘어가 evaluate 가 던지면 NAVIGATING 을 돌려주고, 다른 오류는 그대로 던진다
 */
export async function unlessNavigating<T>(read: () => Promise<T>): Promise<T | typeof NAVIGATING> {
	try {
		return await read();
	} catch (error) {
		if (error instanceof Error && error.message.includes('Execution context was destroyed')) return NAVIGATING;
		throw error;
	}
}
