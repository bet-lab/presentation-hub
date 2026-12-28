/**
 * 서로의 답을 기다리지 않는 조회를 함께 시작하고 모두 끝난 뒤에 답한다. 하나가 실패해도 나머지가 도는 채로 돌려주지 않는다. 부른 쪽이 이어서
 * 폴더를 옮기거나 지울 수 있기 때문이다. 여럿이 실패하면 앞에 적은 것의 오류를 낸다. 그래서 하나씩 기다릴 때와 같은 까닭을 알린다.
 */
export async function together<const T extends readonly unknown[]>(reads: T): Promise<{ -readonly [K in keyof T]: Awaited<T[K]> }> {
	await Promise.allSettled(reads);
	return Promise.all(reads);
}
