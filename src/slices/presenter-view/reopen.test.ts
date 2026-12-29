import { describe, expect, it } from 'vitest';
import { openView } from './view-harness.client.ts';

// 발표 화면이 닫힌 뒤의 발표자 보기.

describe('발표 화면이 닫혔을 때', () => {
	it('잠깐 끊긴 동안에는 기다리고, 3초가 지나도 돌아오지 않으면 다시 여는 단추를 낸다', () => {
		const v = openView();
		const reopen = v.q<HTMLButtonElement>('.ph-presenter-reopen');
		v.state({ at: 2 });
		v.pass(60_000);
		expect(reopen.hidden).toBe(true);
		v.state({ at: 2, connected: false });
		v.pass(2_900);
		expect(reopen.hidden).toBe(true);
		expect(v.text('.ph-presenter-status')).toContain('다시 잇는 중입니다');
		v.pass(100);
		expect(reopen.hidden).toBe(false);
		expect(reopen.textContent).toBe('발표 화면 다시 열기');
		expect(v.text('.ph-presenter-status')).toBe('발표 화면이 닫혔거나 끊겼습니다');
		reopen.click();
		expect(v.life.reopened).toBe(1);
	});

	it('다시 이어지면 단추를 거두고, 다음에 끊긴 때부터 다시 센다', () => {
		const v = openView();
		const reopen = v.q<HTMLButtonElement>('.ph-presenter-reopen');
		v.state({ at: 2 });
		v.state({ at: 2, connected: false });
		v.pass(5_000);
		v.state({ at: 2 });
		expect(reopen.hidden).toBe(true);
		v.state({ at: 2, connected: false });
		v.pass(1_000);
		expect(reopen.hidden).toBe(true);
	});

	it('일반 보기에서 다시 열기에 있던 초점은 다음으로, 마지막 자리에서는 전체 보기로 간다', () => {
		const v = openView();
		const reopen = v.q<HTMLButtonElement>('.ph-presenter-reopen');
		for (const at of [2, 5]) {
			v.state({ at });
			v.state({ at, connected: false });
			v.pass(3_000);
			reopen.focus();
			v.state({ at });
			expect(document.activeElement).toBe(at === 5 ? v.all : v.next);
		}
	});

	it('다시 열기에 초점을 두고 전체 보기를 열었는데 그사이 연결되면 닫을 때 숨은 단추로 돌아가지 않는다', () => {
		const v = openView();
		v.state({ at: 2 });
		v.state({ at: 2, connected: false });
		v.pass(3_000);
		v.q<HTMLButtonElement>('.ph-presenter-reopen').focus();
		v.key('KeyO');
		const tile = document.activeElement;
		v.state({ at: 2 });
		expect(document.activeElement).toBe(tile);
		v.key('Escape');
		expect(document.activeElement).toBe(v.all);
	});

	it('발표 화면과 한 번도 잇지 않았으면 열 자리를 몰라 단추가 없다', () => {
		const v = openView();
		v.pass(60_000);
		expect(v.q<HTMLButtonElement>('.ph-presenter-reopen').hidden).toBe(true);
	});
});
