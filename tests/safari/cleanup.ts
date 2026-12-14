// 실제 Safari 시험의 정리. 단계마다 차례로 하고, 하나가 실패해도 나머지를 모두 한다. 실패는 모아 끝에 한 번 던진다.

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export async function cleanupAll(steps: readonly (() => unknown)[]): Promise<void> {
	const errors: unknown[] = [];
	for (const step of steps) {
		try {
			await step();
		} catch (error) {
			errors.push(error);
		}
	}
	if (errors.length === 0) return;
	if (errors.length === 1) throw errors[0];
	throw new AggregateError(errors, `정리 ${errors.length} 건이 실패했다:\n${errors.map(message).join('\n')}`);
}
