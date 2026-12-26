import { describe, expect, it } from 'vitest';
import { EVENTS_ENDED, RELOAD, watchEventsEnd, type EventsEndNotice } from './events-end.client.ts';

/** 알림 구독의 대역을 감시에 걸고, fail 로 readyState 를 정한 뒤 error 사건을 보낸다 */
const watched = (): { fail: (state: number) => void; shown: EventsEndNotice[]; reloads: () => number } => {
	const target = new EventTarget();
	let state = 0;
	const source = {
		get readyState(): number {
			return state;
		},
		addEventListener: target.addEventListener.bind(target),
		removeEventListener: target.removeEventListener.bind(target),
		dispatchEvent: target.dispatchEvent.bind(target)
	};
	const shown: EventsEndNotice[] = [];
	let reloads = 0;
	watchEventsEnd(source, {
		show: (notice) => shown.push(notice),
		reload: () => {
			reloads += 1;
		}
	});
	const fail = (next: number): void => {
		state = next;
		target.dispatchEvent(new Event('error'));
	};
	return { fail, shown, reloads: () => reloads };
};

describe('덱 목록 화면의 알림 구독이 끝났는지 보기', () => {
	it('다시 붙는 중(CONNECTING)이거나 열린(OPEN) 구독의 error 는 알리지 않는다', () => {
		const { fail, shown } = watched();
		fail(0);
		fail(1);
		expect(shown).toEqual([]);
	});

	it('닫힌(CLOSED) 구독의 error 는 파일 변경이 자동으로 반영되지 않는다는 것과 새로고침하면 된다는 것을 알리고, 단추는 새로고침이다', () => {
		const { fail, shown, reloads } = watched();
		fail(2);
		expect(shown.map(({ message, action }) => ({ message, action }))).toEqual([
			{ message: '파일 변경이 이 화면에 자동으로 반영되지 않습니다. 화면을 새로고침하세요.', action: '새로고침' }
		]);
		expect(EVENTS_ENDED).toBe('파일 변경이 이 화면에 자동으로 반영되지 않습니다. 화면을 새로고침하세요.');
		expect(RELOAD).toBe('새로고침');
		expect(reloads()).toBe(0);
		shown[0]?.run();
		expect(reloads()).toBe(1);
	});

	it('다시 붙다가 끝나면 그때 한 번 알린다', () => {
		const { fail, shown } = watched();
		fail(0);
		fail(2);
		expect(shown).toHaveLength(1);
	});
});
