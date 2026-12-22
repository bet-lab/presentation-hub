/** 작업 공간 인사는 build뿐이다. 목록에는 판이 없고 decks는 첫 건부터 변경이다. */
import { describe, expect, it } from 'vitest';
import { createRevisionSync } from './list-sync.client.ts';

describe('작업 공간의 덱 변경', () => {
	it('목록을 받은 뒤 첫 판을 읽고, 받는 중과 성공 뒤에는 같은 판을 거른다', () => {
		const sync = createRevisionSync('workspace');
		sync.started();
		expect(sync.finished({})).toBeUndefined();
		expect(sync.changed('one')).toBe(true);
		sync.started('one');
		expect(sync.changed('one')).toBe(false);
		expect(sync.finished({})).toBeUndefined();
		expect(sync.changed('one')).toBe(false);
		expect(sync.changed('two')).toBe(true);
	});

	it('첫 읽기와 실패 뒤의 읽기 모두 옛 응답을 기다리지 않고 새 판으로 옮긴다', () => {
		const sync = createRevisionSync('workspace');
		sync.started();
		expect(sync.changed('one')).toBe(true);
		sync.started('one');
		expect(sync.changed('two')).toBe(true);
		sync.started('two');
		expect(sync.finished(null)).toBeUndefined();
		expect(sync.changed('two')).toBe(true);
		sync.started('two');
		expect(sync.finished({})).toBeUndefined();
		expect(sync.changed('two')).toBe(false);
	});

	it('첫 실패를 반복하지 않고 새 알림이 오면 다시 받는다', () => {
		const sync = createRevisionSync('workspace');
		sync.started();
		expect(sync.finished(null)).toBeUndefined();
		expect(sync.changed('one')).toBe(true);
	});

	it('여러 번 겹쳐도 끝난 요청만 표시하고 실패 자체는 재요청을 만들지 않는다', () => {
		const sync = createRevisionSync('workspace');
		let seed = 1012;
		for (let i = 0; i < 128; i++) {
			seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
			sync.started();
			const last = seed % 5;
			for (let j = 0; j <= last; j++) {
				const revision = `${i}-${j}`;
				expect(sync.changed(revision), String(seed)).toBe(true);
				sync.started(revision);
				expect(sync.changed(revision), String(seed)).toBe(false);
			}
			const failed = seed % 2 === 0;
			expect(sync.finished(failed ? null : {}), String(seed)).toBeUndefined();
			expect(sync.changed(`${i}-${last}`), String(seed)).toBe(failed);
		}
	});
});
