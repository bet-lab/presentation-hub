import { expect, it } from 'vitest';
import { deckNames, readDeckTitles } from './deck-titles.wire.ts';

it('덱 id 를 제목에 잇고, 제목이 비었으면 id 를, 겹치면 id 를 함께 적는다', () => {
	const decks = [
		{ id: 'rules', title: ' 작은 규칙 ', theme: 'default' }, { id: 'blank', title: ' ' },
		{ id: 'talk-a', title: '여름 발표' }, { id: 'talk-b', title: '여름 발표' }
	];
	expect([...readDeckTitles({ generation: 'one', decks, unreadable: [] }) ?? []]).toEqual([
		['rules', '작은 규칙'], ['blank', 'blank'], ['talk-a', '여름 발표 (talk-a)'], ['talk-b', '여름 발표 (talk-b)']
	]);
});

it('참고 목록에 실린 덱도 같은 규칙으로 이름을 정한다', () => {
	expect([...deckNames([{ id: 'talk', title: '여름 발표' }, { id: 'old', title: '' }])]).toEqual([['talk', '여름 발표'], ['old', 'old']]);
});

it('덱 목록이 아닌 답은 읽지 않는다', () => {
	expect(readDeckTitles({ message: '닫혔다' })).toBeNull();
	expect(readDeckTitles({ decks: [{ id: 'rules' }] })).toBeNull();
});
