import { expect, it } from 'vitest';
import { readDeckOptions } from './scene-request.client.ts';

const deck = (id: string, title: string, ...scenes: string[]) => ({ id, title, theme: 'default', scenes });

it('장면을 쓰는 덱을 먼저 고르고, 이름이 비었거나 겹치면 id로 구별한다', () => {
	const list = { generation: 'g1', decks: [
		deck('a', '주간 보고', 'title'), deck('b', '주간 보고', 'chart', 'title'), deck('c', ' ', 'chart'), deck('d', '새 덱')
	] };
	expect(readDeckOptions(list, 'chart')).toEqual({
		using: [{ id: 'b', name: '주간 보고 (b)' }, { id: 'c', name: 'c' }], others: [{ id: 'a', name: '주간 보고 (a)' }, { id: 'd', name: '새 덱' }], first: 'b'
	});
	// 쓰는 덱이 없으면 사람이 고른다. 하나뿐이면 그 덱이다.
	expect(readDeckOptions(list, 'poster')).toMatchObject({ using: [], first: '' });
	expect(readDeckOptions({ decks: [deck('a', '보고')] }, 'poster')?.first).toBe('a');
	expect(readDeckOptions({ decks: [{ id: 'a' }] }, 'poster')).toBeNull();
	// 화면에서 넣을 덱으로 고른 것이 앞선다. 그사이 없어졌으면 고르지 않은 것과 같다.
	expect(readDeckOptions(list, 'chart', 'd')?.first).toBe('d');
	expect(readDeckOptions(list, 'poster', 'a')?.first).toBe('a');
	expect(readDeckOptions(list, 'chart', 'gone')?.first).toBe('b');
	expect(readDeckOptions(list, 'poster', 'gone')?.first).toBe('');
});
