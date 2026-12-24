/** 여러 일을 함께 할 때의 상한·결과의 차례·실패를 실제 시간에 기대지 않고 확인한다. */
import { expect, it } from 'vitest';
import { runSeveral } from './run-several.server.ts';

/** 시작한 차례를 적고, 시험이 정한 때에만 끝나는 일이다. */
function controlled() {
	const started: number[] = [];
	const jobs = new Map<number, PromiseWithResolvers<string>>();
	return {
		started,
		run: (item: number) => {
			started.push(item);
			const job = Promise.withResolvers<string>();
			jobs.set(item, job);
			return job.promise;
		},
		finish: (item: number) => jobs.get(item)?.resolve(item + '번'),
		fail: (item: number) => jobs.get(item)?.reject(new Error(item + '번 실패'))
	};
}
/** 이어서 시작할 일이 있으면 시작할 만큼 기다린다. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

it('상한까지만 함께 시작하고, 먼저 끝난 자리에서 다음 것을 꺼낸다. 끝난 차례와 상관없이 준 차례로 돌려준다', async () => {
	const { started, run, finish } = controlled();
	const all = runSeveral([1, 2, 3, 4, 5], 2, run);
	await settle();
	expect(started).toEqual([1, 2]);
	finish(2);
	await settle();
	expect(started).toEqual([1, 2, 3]);
	finish(3);
	finish(1);
	await settle();
	expect(started).toEqual([1, 2, 3, 4, 5]);
	finish(5);
	finish(4);
	expect(await all).toEqual(['1번', '2번', '3번', '4번', '5번']);
});

it('하나가 실패하면 더 시작하지 않고, 시작한 것이 모두 끝난 뒤에 먼저 실패한 까닭을 던진다', async () => {
	const { started, run, finish, fail } = controlled();
	let answer: string | null = null;
	const all = runSeveral([1, 2, 3, 4, 5], 3, run).catch((cause: Error) => { answer = cause.message; });
	await settle();
	fail(2);
	await settle();
	finish(1);
	await settle();
	expect(answer).toBeNull();
	fail(3);
	await all;
	expect(answer).toBe('2번 실패');
	expect(started).toEqual([1, 2, 3]);
});

it('까닭이 없는 실패도 성공으로 치지 않고, 할 일이 없으면 바로 끝난다', async () => {
	await expect(runSeveral([1], 4, () => Promise.reject(undefined))).rejects.toBeUndefined();
	expect(await runSeveral([], 4, () => Promise.reject(new Error('부르지 않는다')))).toEqual([]);
});
