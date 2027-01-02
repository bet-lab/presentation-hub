import { afterEach, expect, it, vi } from 'vitest';
import { PresenterDeck } from './boot.model.ts';
import { readPresenterBoot } from './boot.wire.ts';
import { readMark } from './marks.wire.ts';
import { readRehearsal } from './rehearsal-time.wire.ts';
import { rehearsalTotals } from './rehearsal-time.client.ts';
import { createLiveReview } from './review-live.client.ts';
import { startView, type LinkState } from './view.client.ts';

const revision = 'a'.repeat(64);
const stops = ['intro', 'story', 'story', 'finish'].map((id, at) => ({
	segment: [0, 1, 1, 2][at], beat: at === 2 ? 1 : 0, notes: null, beatNotes: null, anchor: { id, progress: at === 2 ? 0.6 : 0 }
}));
let stop: (() => void) | undefined;
afterEach(() => {
	stop?.();
	localStorage.clear();
	document.body.replaceChildren();
	vi.restoreAllMocks();
});

function presenter(workspace = false, firstPage?: number) {
	const deck = readPresenterBoot(JSON.stringify({
		mode: 'presenter', title: '연습', canvas: { w: 1280, h: 720 },
		stops: firstPage ? stops.map(stop => ({ ...stop, page: firstPage + stop.segment })) : stops,
		...(workspace ? { frame: '/w/draft/decks/talk/card', tag: '"' + 'b'.repeat(64) + '"', screen: revision }
			: { frame: '/decks/talk/card?input=' + revision })
	}), 'https://hub.test');
	if (!(deck instanceof PresenterDeck)) throw new Error('시험 덱을 열지 못했다');
	Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: () => {} });
	let now = 0;
	let receive: (state: LinkState) => void;
	let tick: () => void;
	const send = vi.fn();
	stop = startView(document.body, deck, {
		now: () => now,
		every: (_, fn) => { tick = fn; return () => {}; },
		connect: (listen) => {
			receive = listen;
			return { send, reopen() {}, close() {} };
		},
		// 작업 사본과 발표자 문서는 같다. 청중 문서만 순서가 달라진 상황을 시험한다.
		liveReview: workspace ? (parts) => createLiveReview(parts, {
			current: async () => true, checkPicture: async () => true, editor: vi.fn(),
			list: '/w/draft/requests', local: () => 'unsent', check: vi.fn(), send: vi.fn()
		}) : undefined,
		writer: { start: (ready) => { ready(true); return () => {}; }, save: async () => null, matches: () => false }
	});
	for (const dialog of document.querySelectorAll('dialog')) {
		dialog.showModal = () => { dialog.open = true; };
		dialog.close = () => { dialog.open = false; };
	}
	const state = (at: number, more: Partial<LinkState> = {}) => receive({
		at, connected: true, elapsedMs: now, time: 0, total: stops.length, spot: stops[at].anchor, run: 'stage',
		...(workspace && { screen: revision }), ...more
	});
	const pass = (ms: number) => { now += ms; tick(); };
	const click = (name: string) => {
		const found = [...document.querySelectorAll('button')].find((b) => b.textContent === name && !b.closest('[hidden]'));
		if (!found || found.disabled) throw new Error('누를 수 없는 단추 ' + name);
		found.click();
	};
	const trigger = document.querySelector<HTMLButtonElement>('.ph-rehearsal');
	if (!trigger) throw new Error('연습 단추가 없다');
	const open = () => trigger.click();
	const start = (at: number) => { state(at); open(); click('연습 시작'); };
	const finish = () => {
		open();
		click('회차 마무리');
		const key = Object.keys(localStorage).find((key) => key.startsWith('ph-presenter:rehearsal:'));
		const run = readRehearsal(key ? localStorage.getItem(key) : null);
		if (!run) throw new Error('연습 기록이 없다');
		return run;
	};
	const key = (code: string) => {
		for (const type of ['keydown', 'keyup']) document.body.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true }));
	};
	return { start, finish, open, trigger, pass, state, click, key, send };
}

it('실험의 현재 장면과 자리 수가 같아도 화면 서명이 다르면 표시한 자리로 이동하거나 반복하지 않는다', async () => {
	const v = presenter(true);
	v.state(3);
	v.key('KeyM');
	v.start(0);
	v.open();
	const choose = document.querySelector<HTMLSelectElement>('.ph-rehearsal-panel select');
	if (!choose) throw new Error('반복할 장면을 고를 수 없다');
	choose.value = '3';
	choose.dispatchEvent(new Event('change'));
	const repeat = [...document.querySelectorAll('button')].find((b) => b.textContent === '앞 장면부터 다시');
	expect(repeat?.disabled).toBe(false);
	v.state(0, { screen: 'c'.repeat(64) });
	expect(document.querySelector('.ph-presenter-status')?.textContent).toContain('서로 다른 버전');
	expect(repeat?.disabled).toBe(true);
	repeat?.click();
	v.click('닫기');
	v.key('KeyM');
	v.key('KeyR');
	expect(marks()).toHaveLength(1);
	expect(document.querySelector('.ph-mark-panel[open]')).toBeNull();
	v.key('KeyO');
	v.click('표시한 장면만');
	const again = () => document.querySelector<HTMLButtonElement>('.ph-review-primary');
	expect(again()?.disabled).toBe(true);
	again()?.click();
	expect(v.send).not.toHaveBeenCalled();
	v.state(0);
	expect(again()?.disabled).toBe(false);
	again()?.click();
	await Promise.resolve();
	expect(v.send).toHaveBeenCalledExactlyOnceWith('goto', 3);
});

it('화면 서명이 없는 옛 발표도 현재 구간이나 진행도가 어긋나면 이동을 막고 맞으면 다시 잇는다', () => {
	const v = presenter();
	const link = () => document.querySelector<HTMLElement>('.ph-presenter')?.dataset.link;
	for (const spot of [{ id: 'finish', progress: 0 }, { id: 'story', progress: 0.7 }]) {
		v.state(2, { spot });
		expect(link()).toBe('stale');
	}
	v.state(2);
	expect(link()).toBe('linked');
});

const unload = () => {
	const event = new Event('beforeunload', { cancelable: true });
	window.dispatchEvent(event);
	return event.defaultPrevented;
};

const marks = () => Object.keys(localStorage).filter((key) => key.startsWith('ph-presenter:mark:'))
	.map((key) => readMark(localStorage.getItem(key)));

function memo(text: string, save: boolean) {
	const field = document.querySelector<HTMLTextAreaElement>('.ph-mark-panel textarea');
	if (!field) throw new Error('메모 입력 칸이 없다');
	const before = field.value;
	field.value = text;
	field.dispatchEvent(new Event('input'));
	document.querySelector<HTMLButtonElement>(save ? '.ph-mark-save' : '.ph-mark-actions button')?.click();
	return before;
}

it('연습 중 발표 시계를 시작해도 같은 회차의 표시에 적고, 마치면 바로 발표 시계로 돌아간다', () => {
	const v = presenter();
	v.state(1, { clockWaiting: true });
	v.open();
	v.click('연습 시작');
	v.pass(1200);
	v.click('표시');
	v.state(1, { run: 'reset', elapsedMs: 0 });
	v.pass(2000);
	v.click('개인 메모');
	memo('첫 장면', true);
	const run = v.finish();
	expect(marks()).toMatchObject([{ run: run.id, elapsedMs: 1200, clockWaiting: false, memo: '첫 장면' }]);
	v.click('닫기');
	v.click('표시');
	expect(marks()).toContainEqual(expect.objectContaining({ run: 'reset', elapsedMs: 2000 }));
});

it('같은 자리에서도 회차마다 새 초안을 열고 직접 멈춘 시간과 뒤늦은 저장을 메모 시각에 넣지 않는다', async () => {
	const v = presenter();
	v.state(1, { elapsedMs: 10000 });
	v.click('개인 메모');
	memo('발표 초안', false);
	v.open();
	v.click('연습 시작');
	v.pass(1100);
	v.open();
	v.click('일시정지');
	v.pass(2000);
	v.open();
	v.click('계속');
	v.click('개인 메모');
	await Promise.resolve();
	v.pass(3000);
	expect(memo('연습 메모', true)).toBe('');
	const run = v.finish();
	expect(marks()).toMatchObject([{ run: run.id, elapsedMs: 1100, memo: '연습 메모' }]);
});

it('연습과 실제 시계는 독립이다. 편집이 겹쳐도 재개·끊김·다른 판을 구별하고 마무리할 때만 저장한다', async () => {
	const v = presenter();
	v.state(0);
	v.pass(3000);
	expect(unload()).toBe(false);
	v.start(0);
	expect(unload()).toBe(true);
	v.pass(2000);
	v.click('편집');
	await Promise.resolve();
	v.pass(3000);
	v.click('개인 메모');
	await Promise.resolve();
	v.pass(5000);
	document.querySelector<HTMLButtonElement>('.ph-mark-actions button')?.click();
	await Promise.resolve();
	v.pass(2000);
	expect(v.trigger.textContent).toBe('편집 00:02');
	v.click('취소');
	await Promise.resolve();
	v.pass(1000);
	v.open();
	v.click('일시정지');
	v.pass(4000);
	v.state(0, { connected: false });
	v.pass(5000);
	v.state(0, { input: 'b'.repeat(64) });
	v.pass(1000);
	v.state(1);
	v.pass(2000);
	expect(v.trigger.textContent).toBe('멈춤 00:03');
	v.open();
	v.click('계속');
	v.pass(3000);
	expect(document.querySelector('.ph-presenter-clock')?.textContent).toBe('00:31');
	expect(v.trigger.textContent).toBe('연습 00:06');
	expect(localStorage.length).toBe(0);
	expect(rehearsalTotals(v.finish())).toEqual({
		elapsedMs: 28000, firstMs: 6000, editingMs: 10000, pausedMs: 6000, disconnectedMs: 6000, repeatMs: 0, retryMs: 0
	});
	expect(localStorage.length).toBe(1);
	expect(unload()).toBe(false);
	expect(v.send).not.toHaveBeenCalled();
});

it('첫 장면에서는 이동을 생략하고 마지막 장면에서는 직전부터 반복한다. 범위 밖으로 가거나 직접 종료하면 멈춘다', () => {
	const v = presenter();
	v.start(0);
	v.open();
	v.click('앞 장면부터 다시');
	v.pass(2000);
	expect(v.send).not.toHaveBeenCalled();
	v.state(1);
	v.pass(1000);
	v.state(3);
	v.pass(1000);
	v.open();
	v.click('앞 장면부터 다시');
	expect(v.send.mock.calls).toEqual([['goto', 2]]);
	v.pass(1000);
	v.state(2, { spot: { ...stops[2].anchor, from: 3 } });
	v.pass(2000);
	v.state(3);
	v.pass(3000);
	v.open();
	v.click('반복 종료');
	v.pass(1000);
	const run = v.finish();
	expect(run.repeats).toEqual([{ first: 0, target: 0, last: 1, ms: 3000 }, { first: 2, target: 3, last: 3, ms: 5000 }]);
	expect(rehearsalTotals(run)).toMatchObject({ firstMs: 2000, repeatMs: 8000, retryMs: 1000 });
});

it.each(['timeout', 'disconnect', 'other', 'failed'])('반복 시작을 확인하지 못하면 뒤늦은 이동은 반복으로 세지 않는다 · %s', (reason) => {
	const v = presenter();
	v.start(2);
	v.open();
	v.click('앞 장면부터 다시');
	v.state(2);
	expect(v.trigger.textContent).toContain('이동 중');
	if (reason === 'timeout') v.pass(5100);
	if (reason === 'disconnect') v.state(2, { connected: false });
	if (reason === 'other') v.state(0);
	if (reason === 'failed') v.state(2, { unseen: { at: 1, failed: true, blank: false, next: 1 } });
	v.state(1);
	v.pass(1000);
	expect(v.trigger.textContent).toContain('이동 실패');
	expect(v.finish().repeats).toEqual([]);
	expect(v.send.mock.calls).toEqual([['goto', 1]]);
});

it('목표를 정한 두 구간 중 차이가 더 큰 구간을 먼저 보인다. 전체 목표는 다른 곳에 배분하지 않는다', () => {
	const v = presenter();
	v.state(0);
	v.open();
	const fields = document.querySelectorAll<HTMLInputElement>('.ph-rehearsal-goals input');
	fields[0].value = '10';
	fields[2].value = '45';
	v.click('연습 시작');
	v.pass(8000);
	v.state(1);
	v.pass(28000);
	v.state(3);
	v.pass(11000);
	const run = v.finish();
	expect(run.goals).toEqual([{ segmentId: 'intro', ms: 10000 }, { segmentId: 'finish', ms: 45000 }]);
	const rows = [...document.querySelectorAll('.ph-rehearsal-table tbody tr')];
	expect(rows.map((tr) => tr.firstElementChild?.textContent)).toEqual(['3', '1', '2']);
	expect(rows[0].textContent).toContain('−00:34 단축');
	expect(rows[0].querySelector('small')?.textContent).toBe('목표 00:45');
	expect(document.querySelector('.ph-rehearsal-table thead')?.textContent).not.toContain('직전 대비');
	expect(rows[2].querySelectorAll('td')[2].textContent).toBe('—');
});

it('같은 슬라이드의 첫 진행이 늘면 목표 초과와 직전 회차 대비 증가를 따로 적는다', () => {
	const v = presenter();
	const clock = vi.spyOn(Date, 'now').mockReturnValue(10_000);
	v.state(0);
	v.open();
	const goal = document.querySelector<HTMLInputElement>('.ph-rehearsal-goals input');
	if (!goal) throw new Error('목표 시간 입력칸이 없다');
	goal.value = '10';
	v.click('연습 시작');
	v.pass(7500);
	v.finish();
	v.click('닫기');
	clock.mockReturnValue(20_000);
	v.start(0);
	v.pass(12_000);
	v.finish();
	const cells = document.querySelectorAll('.ph-rehearsal-table tbody td');
	expect(cells[2].textContent).toContain('+00:02 초과');
	expect(cells[2].querySelector('small')?.textContent).toBe('목표 00:10');
	expect(cells[3].textContent).toContain('+00:05 증가');
	expect(cells[3].querySelector('small')?.textContent).toBe('직전 00:07');
});

it('다른 판의 표시를 거르고, 지금 장면의 반복을 끝까지 넘긴 뒤 같은 구간을 다시 고를 수 있다', () => {
	const v = presenter();
	v.state(1);
	v.click('표시');
	const key = Object.keys(localStorage).find((key) => key.startsWith('ph-presenter:mark:'));
	if (!key) throw new Error('표시가 없다');
	const mark = JSON.parse(localStorage.getItem(key) ?? 'null');
	localStorage.setItem(key, JSON.stringify({ ...mark, revision: 'b'.repeat(64) }));
	window.dispatchEvent(new Event('pageshow'));
	v.start(2);
	v.open();
	const select = document.querySelector<HTMLSelectElement>('.ph-rehearsal-panel select');
	expect(select?.options.length).toBe(1);
	v.click('앞 장면부터 다시');
	v.state(1);
	v.state(2);
	v.state(3);
	v.open();
	expect(select?.value).toBe('2');
	v.click('앞 장면부터 다시');
	expect(v.send.mock.calls).toEqual([['goto', 1], ['goto', 1]]);
});

it('연습 목표와 지난 기록에 발표 때의 표시 번호가 남는다', () => {
	const v = presenter(false, 11);
	v.start(1);
	v.pass(2000);
	expect(document.querySelector('[aria-label="슬라이드 12 목표 시간(초)"]')).toBeTruthy();
	expect(v.finish().stops.map(point => point.page)).toEqual([11, 12, 12, 13]);
});
