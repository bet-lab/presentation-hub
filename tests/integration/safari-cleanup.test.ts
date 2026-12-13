import { expect, it } from 'vitest';
import { cleanupAll } from '../safari/cleanup.ts';

// 실제 Safari 시험의 정리. 하나가 실패해도 나머지를 모두 하고, 실패는 끝에 한 번에 알린다.

it('정리 하나가 실패해도 나머지를 모두 하고, 실패를 모아 한 번에 던진다', async () => {
	const done: string[] = [];
	const step =
		(name: string, fail = false) =>
		async (): Promise<void> => {
			done.push(name);
			if (fail) throw new Error(`${name} 실패`);
		};
	const result = cleanupAll([step('서버 1', true), step('서버 2'), step('폴더 1', true), step('폴더 2')]);
	await expect(result).rejects.toThrow(/서버 1 실패[\s\S]*폴더 1 실패/);
	expect(done).toEqual(['서버 1', '서버 2', '폴더 1', '폴더 2']);
});

it('동기로 던지는 정리도 받아 넘기고, 모두 되면 아무것도 던지지 않는다', async () => {
	const done: string[] = [];
	await expect(
		cleanupAll([
			() => {
				throw new Error('요약 실패');
			},
			async () => {
				done.push('정리');
			}
		])
	).rejects.toThrow(/요약 실패/);
	expect(done).toEqual(['정리']);
	await expect(cleanupAll([async () => {}])).resolves.toBeUndefined();
});
