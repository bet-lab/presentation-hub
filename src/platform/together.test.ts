/** 서로 기대지 않는 읽기를 겹쳤을 때의 결과와 실패를 실제 시간에 기대지 않고 확인한다. */
import { expect, it } from 'vitest';
import { together } from './together.server.ts';

it('준 차례로 돌려주고, 하나가 실패하면 나머지가 끝난 뒤에 앞에 적은 것의 오류를 낸다', async () => {
	expect(await together([Promise.resolve('앞'), undefined, Promise.resolve(2)])).toEqual(['앞', undefined, 2]);
	const slow = Promise.withResolvers<string>();
	const first = Promise.withResolvers<string>();
	let result = '';
	const all = together([first.promise, slow.promise, Promise.reject(new Error('셋째'))]).catch((error: unknown) => { result = String(error); });
	first.reject(new Error('첫째'));
	await new Promise((resolve) => setImmediate(resolve));
	// 아직 읽는 것이 남아 있다. 부른 쪽이 먼저 파일을 바꾸거나 정리하지 못하게 기다린다.
	expect(result).toBe('');
	slow.resolve('늦게');
	await all;
	expect(result).toBe('Error: 첫째');
});
