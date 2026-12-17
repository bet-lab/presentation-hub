// 시험의 정리 도우미. 허브 닫기, 캐시 지우기, 임시 리포 지우기처럼 여러 정리를 차례로 할 때, 앞의 것이 던져도 뒤의 것을 건너뛰지 않는다.

/** 정리를 주어진 차례로 끝까지 한다. 하나가 던져도 나머지를 하고, 던진 것은 모아 두었다가 끝에 함께 던진다 */
export async function cleanAll(steps: readonly (() => Promise<void>)[]): Promise<void> {
	const failed: unknown[] = [];
	for (const step of steps) {
		try {
			await step();
		} catch (error) {
			failed.push(error);
		}
	}
	if (failed.length === 1) throw failed[0];
	if (failed.length > 1) throw new AggregateError(failed, `정리 ${failed.length} 가지가 실패했다`);
}
