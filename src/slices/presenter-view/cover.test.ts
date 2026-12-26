import { describe, expect, it } from 'vitest';
import { openView } from './view-harness.client.ts';

// 발표자 보기에서 청중 화면 가리기. 가렸는지는 발표 화면이 보낸 상태로만 그리고, 키와 단추는 명령으로 보내기만 한다.

const toggle = (v: ReturnType<typeof openView>): HTMLButtonElement => v.q('.ph-presenter-cover');
const notice = (v: ReturnType<typeof openView>): string | null => v.text('.ph-presenter-covered');

describe('발표자 보기의 화면 가리기', () => {
	it('B 와 . 은 검은 화면, W 는 흰 화면을 청하고, 단추는 검은 화면을 청한다', () => {
		const v = openView();
		v.state({ at: 1 });
		for (const code of ['KeyB', 'Period', 'KeyW']) v.key(code);
		toggle(v).click();
		expect(v.sent.map(([action]) => action)).toEqual(['coverBlack', 'coverBlack', 'coverWhite', 'coverBlack']);
	});

	it('가려진 동안 지금 화면 위에 글로 알리고, 풀리면 지운다', () => {
		const v = openView();
		v.state({ at: 1 });
		expect(notice(v)).toBe('');
		expect(toggle(v).textContent).toBe('화면 가리기');
		v.state({ at: 1, cover: 'black' });
		expect(notice(v)).toBe('청중 화면을 검게 가렸습니다');
		expect(v.q('.ph-presenter-covered').getAttribute('aria-live')).toBe('polite');
		expect(v.q<HTMLElement>('.ph-presenter').dataset.cover).toBe('black');
		expect(toggle(v).textContent).toBe('화면 보이기');
		v.state({ at: 1, cover: 'white' });
		expect(notice(v)).toBe('청중 화면을 희게 가렸습니다');
		v.state({ at: 1 });
		expect(notice(v)).toBe('');
		expect(v.q<HTMLElement>('.ph-presenter').dataset.cover).toBeUndefined();
	});

	it('흰 화면을 단추로 풀면 같은 색을 다시 청해 푼다', () => {
		const v = openView();
		v.state({ at: 1, cover: 'white' });
		toggle(v).click();
		expect(v.sent).toEqual([['coverWhite', undefined]]);
	});

	it('가려진 동안에는 처음과 마지막 자리에서도 이전·다음 단추로 풀 수 있다', () => {
		const v = openView();
		v.state({ at: 5, cover: 'black' });
		expect([v.prev.disabled, v.next.disabled]).toEqual([false, false]);
		v.state({ at: 5 });
		expect(v.next.disabled).toBe(true);
		v.state({ at: 0, cover: 'black' });
		expect(v.prev.disabled).toBe(false);
	});

	it('가려진 동안 지금 슬라이드의 번호를 골라도 보내서 화면을 다시 보인다', () => {
		const v = openView();
		v.state({ at: 3, cover: 'black' });
		v.key('Digit2');
		v.key('Enter');
		expect(v.sent).toEqual([['goto', 3]]);
	});

	it('이어지지 않았으면 단추를 끄고 보내지 않으며, 끊긴 동안에는 가려졌다고 알리지 않는다', () => {
		const v = openView();
		expect(toggle(v).disabled).toBe(true);
		v.key('KeyB');
		v.state({ at: 1, cover: 'black', connected: false });
		expect(toggle(v).disabled).toBe(true);
		expect(notice(v)).toBe('');
		expect(v.sent).toEqual([]);
	});
});
