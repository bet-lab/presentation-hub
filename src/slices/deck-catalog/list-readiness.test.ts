import { describe, expect, it } from 'vitest';
import { createRevisionSync } from './list-sync.client.ts';
import { DeckQuery } from './list-view.values.ts';
import { filterList, readDeckList, readDeckRevision, type DeckListJson } from './list.wire.ts';

const deck: DeckListJson['decks'][number] = { id: 'test', title: '시험', canvas: { w: 1280, h: 720 }, theme: 'default', segmentCount: 1, warnings: [] };
const bake: DeckListJson['decks'][number]['bake'] = { input: 'a', state: 'failed', different: [2, 3] };
const live: DeckListJson = {
	generation: null,
	revision: 'one',
	decks: [{ ...deck, bake }],
	unreadable: []
};

describe('덱 판정의 경계', () => {
	it('세대와 판정은 거른 뒤에도 남고 작업 공간에서는 생략한다', () => {
		expect(readDeckList(live)).toEqual(live);
		expect(filterList(live, DeckQuery.of('시험'))).toEqual(live);
		const workspace = { decks: [deck], unreadable: [] };
		expect(readDeckList(workspace)).toEqual(workspace);
	});

	it('라이브에서 노트 대조 값만 읽고, 값이 틀리면 해당 덱의 대조 값만 버린다', () => {
		const tag = '"' + 'a'.repeat(64) + '"';
		const notes = { tag, screen: 'b'.repeat(64), comparison: 'c'.repeat(64) };
		const row = { ...deck, tag, bake };
		const other = { ...row, id: 'other', notes };
		const read = (value: unknown) => readDeckList({ ...live, decks: [{ ...row, notes: value }, other] });
		expect(read({ ...notes, text: '목록에 넣지 않는 글' })).toEqual({ ...live, decks: [{ ...row, notes }, other] });
		for (const wrong of [null, '본문', { tag: '잘못된 태그' }, { tag: '"' + 'd'.repeat(64) + '"' }, { screen: '글' }, { comparison: null }]) {
			const value = wrong && typeof wrong === 'object' ? { ...notes, ...wrong } : wrong;
			expect(read(value)).toEqual({ ...live, decks: [row, other] });
		}
	});

	it('모르는 상태, 잘못된 입력과 다른 자리 번호를 거절한다', () => {
		for (const wrong of [
			{ state: 'unknown' }, { input: null }, { different: null },
			...[[-1], [0], [1.5], [1, 1], [3, 2], ['1']].map((different) => ({ different }))
		]) {
			expect(readDeckList({ ...live, decks: [{ ...deck, bake: { ...bake, ...wrong } }] })).toBeNull();
		}
	});

	it('확인하지 못한 자리는 실패에만 싣고 차이를 확인한 번호와 겹치지 않는다', () => {
		const read = (unchecked: unknown, state = 'failed') =>
			readDeckList({ ...live, decks: [{ ...deck, bake: { ...bake, state, unchecked } }] });
		expect(read([1, 4])?.decks[0]?.bake).toEqual({ ...bake, unchecked: [1, 4] });
		for (const wrong of [null, '1', [0], [1.5], [1, 1], [4, 1], [2]]) expect(read(wrong)).toBeNull();
		expect(read([1], 'ready')).toBeNull();
	});

	it('알림은 문자열 판만 읽고, 이미 알린 파일을 커밋했다는 알림은 넘긴다', () => {
		expect(readDeckRevision('{"revision":"one"}')).toBe('one');
		expect(readDeckRevision('{"revision":"two","saved":true}')).toBeNull();
		for (const text of ['{', 'null', '{}', '{"revision":1}']) expect(readDeckRevision(text)).toBeNull();
	});
});

describe('목록의 판과 접속 인사', () => {
	it('첫 실패가 먼저 도착하면 첫 인사를 재시도로 세지 않고 재접속 때 다시 받는다', () => {
		const sync = createRevisionSync();
		sync.started();
		expect(sync.finished(null)).toBeUndefined();
		expect(sync.changed('one')).toBe(false);
		expect(sync.changed('one')).toBe(true);
	});

	it('첫 읽기가 실패해도 다음 요청 도중 재접속으로 알린 판은 잃지 않는다', () => {
		const sync = createRevisionSync();
		sync.started();
		expect(sync.changed('one')).toBe(false);
		expect(sync.finished(null)).toBeUndefined();
		sync.started();
		expect(sync.changed('two')).toBe(false);
		expect(sync.finished(null)).toBe('two');
	});

	it('첫 성공 뒤에 받은 인사가 더 새로우면 변경을 놓치지 않는다', () => {
		const sync = createRevisionSync();
		sync.started();
		expect(sync.finished(live)).toBeUndefined();
		expect(sync.changed('two')).toBe(true);
	});

	it('첫 요청과 인사가 겹치면 응답의 판이 다를 때만 한 번 더 받는다', () => {
		const sync = createRevisionSync();
		sync.started();
		expect(sync.changed('one')).toBe(false);
		expect(sync.changed('one')).toBe(false);
		expect(sync.finished({ revision: 'old' })).toBe('one');
		sync.started('one');
		expect(sync.finished(live)).toBeUndefined();
		expect(sync.changed('one')).toBe(false);
	});

	it('첫 인사 뒤의 새 판은 기다리지 않고, 중복은 무시하며, 실패한 판은 다음 인사에 다시 청한다', () => {
		const sync = createRevisionSync();
		sync.started();
		expect(sync.changed('one')).toBe(false);
		expect(sync.changed('two')).toBe(true);
		sync.started('two');
		expect(sync.changed('two')).toBe(false);
		expect(sync.finished(null)).toBeUndefined();
		expect(sync.changed('two')).toBe(true);
		sync.started('two');
		expect(sync.finished({ revision: 'three' })).toBeUndefined();
		expect(sync.changed('three')).toBe(false);
	});
});

describe('빌드로 다시 받는 목록과 라이브 알림', () => {
	function connected() {
		const sync = createRevisionSync();
		sync.started();
		expect(sync.changed('one')).toBe(false);
		expect(sync.finished(live)).toBeUndefined();
		return sync;
	}

	it('빌드와 함께 온 판이 응답과 같으면 재접속 인사까지 다시 받지 않는다', () => {
		const sync = connected();
		sync.started();
		expect(sync.changed('two')).toBe(false);
		expect(sync.changed('two')).toBe(false);
		expect(sync.finished({ revision: 'two' })).toBeUndefined();
		expect(sync.changed('two')).toBe(false);
		expect(sync.changed('three')).toBe(true);
	});

	it('빌드 요청이 먼저 끝나도 이미 받은 판만 건너뛴다', () => {
		const sync = connected();
		sync.started();
		expect(sync.finished({ revision: 'two' })).toBeUndefined();
		expect(sync.changed('two')).toBe(false);
		expect(sync.changed('three')).toBe(true);
	});

	it('빌드 응답을 기다리는 동안 별도의 판이 오면 바로 받고 앞 판으로 돌아와도 놓치지 않는다', () => {
		const sync = connected();
		sync.started();
		expect(sync.changed('two')).toBe(false);
		expect(sync.changed('three')).toBe(true);
		sync.started('three');
		expect(sync.changed('three')).toBe(false);
		expect(sync.changed('one')).toBe(true);
	});

	for (const response of [live, null]) {
		it(`빌드 요청이 ${response ? '앞 판을 받으면' : '실패하면'} 그 사이 알린 판을 한 번 더 청한다`, () => {
			const sync = connected();
			sync.started();
			expect(sync.changed('two')).toBe(false);
			expect(sync.finished(response)).toBe('two');
			sync.started('two');
			expect(sync.finished(null)).toBeUndefined();
			expect(sync.changed('two')).toBe(true);
		});
	}
});
