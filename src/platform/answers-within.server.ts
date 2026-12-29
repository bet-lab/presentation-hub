import { once } from 'node:events';

/** atOnce 개씩 답을 구한다. over 가 울리면 남은 것을 시작하지 않고 그때까지의 답만 준다. 답하지 못한 자리는 null 이다 */
export async function answersWithin<T, A>(
	items: readonly T[], atOnce: number, answer: (item: T) => Promise<A>, over?: AbortSignal
): Promise<(A | null)[]> {
	const answers = items.map((): A | null => null);
	const rest = items.entries();
	const work = async () => {
		for (const [index, item] of rest) {
			if (over?.aborted) return;
			answers[index] = await answer(item);
		}
	};
	const all = Promise.all(Array.from({ length: atOnce }, work));
	await (over && !over.aborted ? Promise.race([all, once(over, 'abort')]) : all);
	return [...answers];
}
