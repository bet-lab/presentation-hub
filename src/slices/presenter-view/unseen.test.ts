import { describe, expect, it } from 'vitest';
import { openView } from './view-harness.client.ts';

// 청중 화면에 그림이 나오지 않은 자리의 알림. 번호와 노트는 발표 화면이 알린 자리(청중이 보는 자리) 그대로 그린다.

const failed = { failed: true, next: null, blank: false };

describe('청중 화면에 나오지 않은 자리', () => {
	it('못 불러왔으면 무엇이 일어났는지와 다음에 누를 것을 알리고, 번호와 노트는 청중이 보는 자리에 둔다', () => {
		const v = openView();
		v.state({ at: 2, unseen: { ...failed, at: 3, next: 3 } });
		const status = v.q('.ph-presenter-status');
		expect(status.textContent).toBe('2번 슬라이드를 불러오지 못했습니다. 청중 화면은 그대로입니다. 다음을 누르면 다시 불러옵니다.');
		expect(status.classList.contains('ph-presenter-missed')).toBe(true);
		expect(v.text('.ph-presenter-place-now')).toBe('1');
		expect(v.text('.ph-presenter-notes-body')).toContain('첫 문단');
		v.state({ at: 3 });
		expect(status.textContent).toBe('');
		expect(status.classList.contains('ph-presenter-missed')).toBe(false);
	});

	it('다음이 다른 슬라이드로 가거나 이전에서 못 불러왔으면 그대로 알린다', () => {
		const v = openView();
		const texts = [
			{ at: 2, unseen: { ...failed, at: 3, next: 4 } },
			{ at: 4, unseen: { ...failed, at: 5, next: 5 } },
			{ at: 4, unseen: { ...failed, at: 3, next: 3 } },
			{ at: 5, unseen: { ...failed, at: 3, next: 0 } },
			{ at: 0, unseen: { ...failed, at: 0, next: 0, blank: true } }
		].map((state) => {
			v.state(state);
			return v.text('.ph-presenter-status');
		});
		expect(texts).toEqual([
			'2번 슬라이드를 불러오지 못했습니다. 청중 화면은 그대로입니다. 다음을 누르면 3번 슬라이드로 넘어갑니다.',
			'3번 슬라이드의 2번째 장면을 불러오지 못했습니다. 청중 화면은 그대로입니다. 다음을 누르면 다시 불러옵니다.',
			'2번 슬라이드를 불러오지 못했습니다. 청중 화면은 그대로입니다. 이전을 누르면 다시 불러옵니다.',
			'2번 슬라이드를 불러오지 못했습니다. 청중 화면은 그대로입니다. 이전을 누르면 1번 슬라이드로 넘어갑니다.',
			'1번 슬라이드를 불러오지 못했습니다. 청중 화면이 비어 있습니다. 다음을 누르면 다시 불러옵니다.'
		]);
	});

	it('마지막 자리를 불러오지 못했으면 다음 단추로 다시 부를 수 있다', () => {
		const v = openView();
		v.state({ at: 5, unseen: { ...failed, at: 5, next: 5, blank: true } });
		expect(v.next.disabled).toBe(false);
		v.state({ at: 5 });
		expect(v.next.disabled).toBe(true);
	});

	it('다른 자리로 가던 중에 지금 자리를 고르면 그 자리로 돌아가라고 보낸다', () => {
		const v = openView();
		v.state({ at: 3, unseen: { ...failed, failed: false, at: 4 } });
		v.key('Digit2');
		v.key('Enter');
		expect(v.sent).toEqual([['goto', 3]]);
	});

	it('불러오는 중이면 그것만 알리고, 끊기면 끊긴 것을 먼저 알린다', () => {
		const v = openView();
		const unseen = { at: 3, failed: false, next: null, blank: false };
		v.state({ at: 2, unseen });
		expect(v.text('.ph-presenter-status')).toBe('2번 슬라이드를 불러오는 중입니다.');
		expect(v.q('.ph-presenter-status').classList.contains('ph-presenter-missed')).toBe(false);
		v.state({ at: 2, unseen, connected: false });
		expect(v.text('.ph-presenter-status')).toContain('끊겼습니다');
	});
});

it('읽지 못한 매체는 청중이 보는 슬라이드 번호로만 알리고 다시 읽히면 거둔다', () => {
	const v = openView();
	v.state({ at: 2, mediaUnread: true });
	const status = v.q('.ph-presenter-status');
	expect(status.textContent).toBe('1번 슬라이드의 그림이나 영상을 불러오지 못했습니다. 청중에게는 빈자리로 보입니다.');
	expect(status.classList.contains('ph-presenter-missed')).toBe(true);
	expect(v.text('.desk-audience')).toBe('청중 화면 확인 필요');
	v.state({ at: 2, mediaUnread: true, unseen: { ...failed, at: 3, next: 3 } });
	expect(status.textContent).toContain('2번 슬라이드를 불러오지 못했습니다.');
	v.state({ at: 2 });
	expect(status.textContent).toBe('');
	expect(status.classList.contains('ph-presenter-missed')).toBe(false);
	expect(v.text('.desk-audience')).toBe('청중 화면 표시 중');
});

it('첫 쪽이 11이면 둘째 장의 실패와 다음 장의 이동 안내에는 12와 13을 쓴다', () => {
	const v = openView({}, 11);
	v.state({ at: 2, unseen: { ...failed, at: 3, next: 4 } });
	expect(v.text('.ph-presenter-status')).toMatch(/12번 슬라이드.*13번 슬라이드/);
});
