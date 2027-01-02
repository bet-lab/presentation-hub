import { describe, expect, it } from 'vitest';
import { clockText } from './timer.client.ts';
import { closeView, openView as open } from './view-harness.client.ts';

describe('발표자 보기 화면', () => {
	it('상태를 받기 전에는 기다린다고 알리고, 단추를 모두 끄며, 자리를 정하지 않는다', () => {
		const v = open();
		expect(document.title).toBe('발표자 보기 · 작은 규칙');
		expect(document.documentElement.dataset.desk).toBe('light');
		expect(v.link()).toBe('waiting');
		expect(v.text('.ph-presenter-status')).toBe('발표 화면을 기다리는 중입니다');
		expect(v.text('.ph-presenter-place')).toBe('슬라이드 – / 3 ');
		expect([v.prev, v.next, v.q<HTMLButtonElement>('.ph-presenter-reset'), ...v.stops()].every((b) => b.disabled)).toBe(true);
		expect(v.stops().some((b) => b.hasAttribute('aria-current'))).toBe(false);
	});

	it('자리 띠는 구간마다 묶이고, 단추의 이름은 보이는 수를 품는다', () => {
		const v = open();
		const groups = [...v.root.querySelectorAll('.ph-presenter-segment')].map((g) => g.querySelectorAll('button').length);
		expect(groups).toEqual([3, 1, 2]);
		expect(v.stops().map((b) => [b.textContent, b.getAttribute('aria-label')])).toEqual([
			['1', '슬라이드 1, 1 / 3'],
			['2', '슬라이드 1, 2 / 3'],
			['3', '슬라이드 1, 3 / 3'],
			['2', '슬라이드 2'],
			['3', '슬라이드 3, 1 / 2'],
			['2', '슬라이드 3, 2 / 2']
		]);
	});

	it('번호는 청중 화면에 찍히는 쪽 번호이고, 한 슬라이드에서 여러 번 멈출 때만 그 안의 몇째인지를 덧붙인다', () => {
		const v = open();
		v.state({ at: 3 });
		expect(v.text('.ph-presenter-place')).toBe('슬라이드 2 / 3 ');
		expect(v.q('.ph-presenter-place').getAttribute('aria-label')).toBe('슬라이드 3장 가운데 2번째');
		expect(v.text('.ph-presenter-now .ph-presenter-where')).toBe('슬라이드 2');
		expect(v.text('.ph-presenter-next .ph-presenter-where')).toBe('슬라이드 3 · 1\u00a0/\u00a02');
		v.state({ at: 5 });
		expect(v.text('.ph-presenter-place')).toBe('슬라이드 3 / 3 2 / 2');
		expect([v.text('.ph-presenter-place-now'), v.text('.ph-presenter-place-beat')]).toEqual(['3', '2 / 2']);
	});

	it('받은 자리를 그린다: 전체 위치, 지금과 다음의 자리, 지금 자리 표시, 멈춤점 노트를 구간 노트보다 먼저', () => {
		const v = open();
		v.state({ at: 1 });
		expect(v.link()).toBe('linked');
		expect(v.text('.ph-presenter-status')).toBe('');
		expect(v.text('.ph-presenter-place-now')).toBe('1');
		expect(v.q('.ph-presenter-place').getAttribute('aria-label')).toBe('슬라이드 3장 가운데 1번째, 장면 3개 가운데 2번째');
		expect(v.text('.ph-presenter-now .ph-presenter-where')).toBe('슬라이드 1 · 2\u00a0/\u00a03');
		expect(v.text('.ph-presenter-next .ph-presenter-where')).toBe('슬라이드 1 · 3\u00a0/\u00a03');
		expect(v.stops().map((b) => b.getAttribute('aria-current'))).toEqual([null, 'step', null, null, null, null]);
		const notes = [...v.root.querySelectorAll('.ph-presenter-notes-body p')].map((p) => [p.className, p.textContent]);
		expect(notes).toEqual([
			['ph-presenter-beat-note', '멈춤점에서만'],
			['ph-presenter-note', '첫 문단\n둘째 줄'],
			['ph-presenter-note', '둘째 문단']
		]);
		expect(v.q<HTMLElement>('.ph-presenter').dataset.notes).toBe('some');
		expect([v.prev.disabled, v.next.disabled]).toEqual([false, false]);
	});

	it('노트가 없는 자리는 없다고 쓰고, 처음과 마지막 자리에서는 그쪽 단추를 끈다', () => {
		const v = open();
		v.state({ at: 3 });
		expect(v.text('.ph-presenter-notes-body')).toBe('이 장면에는 노트가 없습니다');
		expect(v.q<HTMLElement>('.ph-presenter').dataset.notes).toBe('none');
		v.state({ at: 0 });
		expect([v.prev.disabled, v.next.disabled]).toEqual([true, false]);
		v.state({ at: 5 });
		expect([v.prev.disabled, v.next.disabled]).toEqual([false, true]);
		expect(v.q<HTMLElement>('.ph-presenter').dataset.last).toBe('true');
		expect(v.text('.ph-presenter-next .ph-presenter-where')).toBe('');
	});

	it('보이는 노트가 바뀌면 첫 줄부터 보이고, 상태를 다시 받거나 넘겨도 글이 그대로면 내려 읽던 곳을 지킨다', () => {
		const v = open();
		v.state({ at: 0 });
		const notes = v.q<HTMLElement>('.ph-presenter-notes-body');
		notes.scrollTop = 120;
		v.state({ at: 0, elapsedMs: 3000 });
		expect(notes.scrollTop).toBe(120);
		v.state({ at: 1 });
		expect(notes.scrollTop).toBe(0);
		// 셋째 구간의 멈춤점에는 제 노트가 없어 구간의 노트를 이어 읽는다
		v.state({ at: 4 });
		notes.scrollTop = 120;
		v.state({ at: 5 });
		expect(v.text('.ph-presenter-notes-body')).toBe('셋째 구간');
		expect(notes.scrollTop).toBe(120);
		v.state({ at: 3 });
		expect(notes.scrollTop).toBe(0);
	});

	it('끊기면 알리고 단추를 끄며, 다시 이어지면 되살린다', () => {
		const v = open();
		v.state({ at: 2 });
		v.state({ at: 2, connected: false });
		expect(v.link()).toBe('lost');
		expect(v.text('.ph-presenter-status')).toBe('발표 화면과 끊겼습니다. 다시 잇는 중입니다');
		expect([v.prev, v.next, ...v.stops()].every((b) => b.disabled)).toBe(true);
		expect(v.text('.ph-presenter-place-beat')).toBe('3 / 3');
		v.state({ at: 2 });
		expect(v.link()).toBe('linked');
		expect(v.stops().every((b) => !b.disabled)).toBe(true);
	});

	it('입력만 바뀌면 안내만 고치고 노트와 시계, 단추와 키를 그대로 둔다', () => {
		const v = open();
		v.state({ at: 1, elapsedMs: 3500 });
		const note = v.q('.ph-presenter-beat-note');
		v.next.focus();
		v.changed(true);
		expect(v.text('.ph-presenter-status')).toContain('발표 화면과 이 창을 다시 열면');
		expect(v.link()).toBe('linked');
		expect(v.q('.ph-presenter-beat-note')).toBe(note);
		expect(document.activeElement).toBe(v.next);
		v.pass(1000);
		expect(v.text('.ph-presenter-clock')).toBe('00:04');
		v.next.click();
		v.key('ArrowLeft');
		expect(v.sent).toEqual([['next', undefined], ['prev', undefined]]);
		v.state({ at: 2 });
		expect(v.text('.ph-presenter-status')).toContain('다시 열면');
		v.changed(false);
		expect(v.text('.ph-presenter-status')).toBe('');
	});

	it('문서의 판이 다르면 목록이 같아도 명령을 막고, 끊겼다 같은 판으로 돌아오면 저장 안내만 남긴다', () => {
		const v = open();
		const expected = '발표 화면과 이 창이 서로 다른 버전입니다. 두 창을 다시 열어 주세요.';
		const input = 'b'.repeat(64);
		for (const total of [6, 9]) {
			v.state({ input, total });
			v.changed(false);
			expect(v.link()).toBe('stale');
			expect(v.text('.ph-presenter-status')).toBe(expected);
			expect(v.next.disabled).toBe(true);
			v.key('ArrowRight');
			v.q<HTMLButtonElement>('.ph-presenter-reset').click();
			v.changed(true);
			expect(v.text('.ph-presenter-status')).toBe(expected);
		}
		expect(v.sent).toEqual([]);
		v.state({ input, connected: false });
		expect(v.text('.ph-presenter-status')).toContain('끊겼습니다');
		v.state({ input: 'a'.repeat(64) });
		expect(v.link()).toBe('linked');
		expect(v.text('.ph-presenter-status')).toContain('다시 열면');
		v.changed(false);
		expect(v.text('.ph-presenter-status')).toBe('');
		v.next.click();
		expect(v.sent).toEqual([['next', undefined]]);
	});

	it('발표 화면을 기다리거나 끊겼거나 자리 수가 다르면 이음 안내가 먼저다', () => {
		const v = open();
		v.changed(true);
		expect(v.text('.ph-presenter-status')).toContain('기다리는 중');
		v.state({ connected: false });
		expect(v.text('.ph-presenter-status')).toContain('끊겼습니다');
		v.state({ total: 9 });
		expect(v.text('.ph-presenter-status')).toContain('다시 불러오세요');
		expect(v.next.disabled).toBe(true);
		v.state();
		expect(v.text('.ph-presenter-status')).toContain('다시 열면');
	});

	it('카드 한 장의 판을 찾지 못하면 재연결과 저장 취소 뒤에도 자리와 시계 명령을 막는다', () => {
		const v = open();
		v.state();
		const next = v.q<HTMLIFrameElement>('.ph-presenter-next iframe');
		const doc = next.contentDocument;
		if (!doc) throw new Error('다음 화면이 없다');
		doc.write('<!doctype html><meta name="ph-card-expired">');
		next.dispatchEvent(new Event('load'));
		v.changed(true);
		v.state({ connected: false });
		v.state({ input: 'a'.repeat(64) });
		v.changed(false);
		expect(v.link()).toBe('stale');
		expect(v.text('.ph-presenter-status')).toBe('이 버전의 화면을 불러올 수 없습니다. 두 창을 다시 열어 주세요.');
		// 전체 보기와 노트, 단축키의 단추는 발표 화면에 보내는 명령이 아니다
		const commands = [...v.root.querySelectorAll('button')].filter((b) => b !== v.all && !b.hidden && b.closest('.ph-presenter-notes, .ph-shortcuts, .ph-key-panel') === null);
		expect(commands.every((b) => b.disabled)).toBe(true);
		expect(v.q<HTMLButtonElement>('.ph-shortcuts').disabled).toBe(false);
		v.key('ArrowRight');
		v.next.click();
		v.q<HTMLButtonElement>('.ph-presenter-reset').click();
		expect(v.sent).toEqual([]);
	});

	it('발표 화면의 자리 수가 이 창의 덱과 다르면 다시 불러오라고 알리고, 단추도 키도 보내지 않는다', () => {
		const v = open();
		v.state({ at: 1, total: 9 });
		expect(v.link()).toBe('stale');
		expect(v.text('.ph-presenter-status')).toBe('발표 화면의 덱이 바뀌었습니다. 이 창을 다시 불러오세요');
		v.next.click();
		v.key('ArrowRight');
		v.key('End');
		expect(v.sent).toEqual([]);
	});

	it('단추와 키는 명령으로 보내기만 하고, 자리는 받은 상태로만 바뀐다', () => {
		const v = open();
		v.state({ at: 1 });
		v.next.click();
		v.prev.click();
		v.stops()[4]?.click();
		v.q<HTMLButtonElement>('.ph-presenter-reset').click();
		v.key('ArrowRight');
		v.key('ArrowLeft');
		v.key('Home');
		v.key('End');
		expect(v.sent).toEqual([
			['next', undefined],
			['prev', undefined],
			['goto', 4],
			['resetClock', undefined],
			['next', undefined],
			['prev', undefined],
			['goto', 0],
			['goto', 5]
		]);
		expect(v.text('.ph-presenter-place-beat')).toBe('2 / 3');
	});

	it('마우스나 손가락으로 누른 단추에는 초점을 남기지 않아 스페이스가 다음 자리로 넘기고, 키보드로 누른 단추에는 남긴다', () => {
		const v = open();
		v.state({ at: 1 });
		const buttons = [v.prev, v.next, v.q<HTMLButtonElement>('.ph-presenter-reset'), v.stops()[4]];
		const focusAfter = (detail: number) =>
			buttons.map((button) => {
				button?.focus();
				button?.dispatchEvent(new MouseEvent('click', { detail, bubbles: true, cancelable: true }));
				return document.activeElement === button;
			});
		expect(focusAfter(1)).toEqual([false, false, false, false]);
		expect(focusAfter(0)).toEqual([true, true, true, true]);
	});

	it('이어지기 전에 누른 키는 보내지 않는다', () => {
		const v = open();
		v.key('ArrowRight');
		v.state({ at: 0, connected: false });
		v.key('ArrowRight');
		expect(v.sent).toEqual([]);
	});

	it('경과 시간은 받은 값에 받은 뒤 지난 시간을 더하고, 화면 읽기 이름은 분이 바뀔 때만 고치며, 끊기면 멈춘다', () => {
		const v = open();
		const clock = v.q<HTMLTimeElement>('.ph-presenter-clock');
		expect([clock.textContent, clock.getAttribute('aria-label')]).toEqual(['00:00', '지난 시간 0초']);
		v.state({ elapsedMs: 59_000 });
		expect([clock.textContent, clock.getAttribute('aria-label')]).toEqual(['00:59', '지난 시간 59초']);
		v.pass(500);
		expect(clock.textContent).toBe('00:59');
		v.pass(500);
		expect([clock.textContent, clock.getAttribute('aria-label'), clock.dateTime]).toEqual(['01:00', '지난 시간 1분 0초', 'PT60S']);
		v.pass(1000);
		expect([clock.textContent, clock.getAttribute('aria-label')]).toEqual(['01:01', '지난 시간 1분 0초']);
		v.state({ elapsedMs: 61_500, connected: false });
		v.pass(5000);
		expect(clock.textContent).toBe('01:01');
	});

	it('거두면 잇기와 시계를 그만두고, 화면을 지우며, 키를 더 듣지 않는다', () => {
		const v = open();
		v.state({ at: 1 });
		closeView();
		expect(v.life).toMatchObject({ portClosed: true, ticking: false });
		expect(v.root.querySelector('.ph-presenter')).toBeNull();
		v.key('ArrowRight');
		expect(v.sent).toEqual([]);
	});
});

describe('경과 시간의 글', () => {
	it('한 시간이 안 되면 분:초, 넘으면 시:분:초이고, 음수는 0 이다', () => {
		expect([0, 59_999, 60_000, 3_599_999, 3_600_000, 3_725_000, -5].map(clockText)).toEqual([
			'00:00',
			'00:59',
			'01:00',
			'59:59',
			'1:00:00',
			'1:02:05',
			'00:00'
		]);
	});
});

it('반복 중 마지막 장면의 다음은 첫 장면이고 그 자리에서 종료하면 다음이 사라진다', () => {
	const v = open();
	v.state({ at: 5, looping: true });
	expect(v.next.disabled).toBe(false);
	expect(v.text('.ph-presenter-next .ph-presenter-where')).toBe('슬라이드 1 · 1\u00a0/\u00a03');
	v.state({ at: 5 });
	expect(v.next.disabled).toBe(true);
	expect(v.text('.ph-presenter-next .ph-presenter-where')).toBe('');
});

it('반복 시간을 보낸 화면에만 단추와 키로 멈춤·이어서 재생·끝내기를 보낸다', () => {
	const v = open();
	v.state({ looping: true });
	v.key('KeyX');
	expect(v.root.querySelector('.ph-loop-end')).toBeNull();
	v.state({ looping: true, loopSeconds: 5 });
	const pause = v.q<HTMLButtonElement>('.ph-loop-toggle');
	expect(pause.dataset.tip).toBe('자동 반복 일시정지 (K)');
	pause.click();
	v.state({ looping: true, loopSeconds: 5, loopPaused: true });
	expect(pause.dataset.tip).toBe('자동 반복 이어 하기 (K)');
	v.key('KeyK');
	v.key('KeyX');
	v.state();
	expect(v.root.querySelector('.ph-loop-toggle')).toBeNull();
	v.key('KeyK');
	expect(v.sent).toEqual([['pauseLoop', undefined], ['resumeLoop', undefined], ['endLoop', undefined]]);
});
