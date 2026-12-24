/**
 * 준 차례로 꺼내 limit개까지 함께 한다. 결과는 준 차례다.
 * 하나가 실패하면 더 꺼내지 않는다. 뒤에서 도는 일이 남지 않게, 시작한 것이 모두 끝난 다음에 먼저 실패한 까닭을 던진다.
 */
export async function runSeveral<T, R>(items: readonly T[], limit: number, run: (item: T) => Promise<R>): Promise<R[]> {
	const results: R[] = [];
	const failures: unknown[] = [];
	const rest = items.entries();
	async function work(): Promise<void> {
		for (const [index, item] of rest) {
			try {
				results[index] = await run(item);
			} catch (cause) {
				failures.push(cause);
			}
			if (failures.length) return;
		}
	}
	await Promise.all(Array.from({ length: Math.min(limit, items.length) }, work));
	if (failures.length) throw failures[0];
	return results;
}
