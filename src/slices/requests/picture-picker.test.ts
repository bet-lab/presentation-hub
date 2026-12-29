/** 눈에 보이는 그림 영역과 메시지 답이 맞아야 같은 순서의 표시가 생긴다. */
import { expect, it, onTestFinished, vi } from 'vitest';
import { showPicker } from './picture-picker-harness.svelte.ts';
import type { MarkJson } from './request.wire.ts';

const picture = { document: '1'.repeat(32), generation: '2'.repeat(16), seq: 7, segment: 's1' };
const canvas = { w: 1280, h: 720 };
const rect = { x: 40, y: 60, w: 92, h: 36 };
const object = { name: '점', id: '2-1', from: '/values/0/1', data: { 계열: '규칙 30', 범주: '20세대', 값: '52.7' }, code: null, rect };

/** jsdom에는 실제 배치와 포인터 캡처가 없다. 한 변 길이가 다른 그림을 페이지 원점에서 떨어뜨려 놓는다. */
function picker(extra: Partial<Parameters<typeof showPicker>[0]> = {}) {
	const picked: Omit<MarkJson, 'n'>[] = [], errors: string[] = [];
	const screen = showPicker({
		frame: null, canvas: { w: 1, h: 1 }, marks: [],
		onpick: (place) => picked.push(place), onerror: (message) => errors.push(message), ...extra
	});
	onTestFinished(screen.close);
	/** 비활성 상태를 풀었을 때 새로 그려진 단추에 입력한다. */
	function current() {
		const input = document.querySelector<HTMLButtonElement>('[data-picture-input]');
		if (!input) throw new Error('그림을 선택할 수 없습니다.');
		return Object.assign(input, {
			getBoundingClientRect: () => new DOMRect(40, 50, 400, 200),
			setPointerCapture: () => {}, hasPointerCapture: () => false
		});
	}
	/** 터치는 마우스처럼 누르되 물체를 미리 묻지 않는다. */
	const send = (type: string, x: number, y: number, pointerType = 'touch') => {
		current().dispatchEvent(new PointerEvent(type, { bubbles: true, isPrimary: true, button: 0, pointerId: 1, clientX: x, clientY: y, pointerType }));
	};
	/** 누른 뒤 움직이지 않고 손을 뗀다. */
	const tap = (x: number, y: number) => {
		send('pointerdown', x, y);
		send('pointerup', x, y);
	};
	return { ...screen, input: current(), picked, errors, send, tap };
}

/** 그림에 보낸 번호를 그대로 답한다. 무대가 공개한 메시지만 주고받는다. */
function stage() {
	const frame = document.createElement('iframe');
	document.body.append(frame);
	onTestFinished(() => frame.remove());
	const source = frame.contentWindow;
	if (!source) throw new Error('무대가 없습니다.');
	const questions: { serial: number }[] = [];
	vi.spyOn(source, 'postMessage').mockImplementation((data: { serial: number }) => { questions.push(data); });
	const reply = (index: number, patch: Record<string, unknown>, origin = location.origin) => {
		window.dispatchEvent(new MessageEvent('message', {
			origin, source, data: { type: 'object-found', ...picture, serial: questions[index].serial, object, ...patch }
		}));
	};
	return { frame, questions, reply };
}

it('정지 그림은 누르면 작은 영역, 바깥까지 끌면 잘라 낸 영역만 상대 좌표로 남긴다', () => {
	const { tap, picked, send } = picker();
	tap(240, 150);
	send('pointerdown', 340, 200);
	send('pointermove', 0, 100);
	send('pointerup', 0, 100);
	send('pointerdown', 240, 150);
	send('pointercancel', 240, 150);
	send('pointerup', 240, 150);
	expect(picked).toEqual([
		{ region: { x: 0.48, y: 0.48, w: 0.04, h: 0.04 } },
		{ region: { x: 0, y: 0.25, w: 0.75, h: 0.5 } }
	]);
});

it('그림이 바뀌면 끌던 영역을 버리고 비활성화해도 기존 번호는 보인다', () => {
	const { send, change, picked, errors } = picker();
	send('pointerdown', 240, 150);
	change({ canvas, picture });
	send('pointerup', 340, 200);
	expect(picked).toEqual([]);
	expect(errors).toHaveLength(1);
	change({ marks: [{ region: rect, n: 2 }], disabled: true });
	expect(document.querySelector('[data-picture-input]')).toBeNull();
	expect(document.querySelector('[data-picture-mark="2"]')?.textContent).toContain('②');
});

it.each([
	{ y: 0, edge: 'top' },
	{ y: 648, edge: 'bottom' }
])('그림 끝의 글을 가리키면 설명은 글 바깥에 두고 선택한 글의 위치와 높이는 유지한다 ($edge)', async ({ y, edge }) => {
	const { frame, reply } = stage();
	const region = { x: 0, y, w: 320, h: 72 };
	const title = { name: '글', data: { text: '점으로 그리는 삼각수' } };
	const { send } = picker({ frame, canvas, picture, marks: [{ n: 1, region, object: title }] });
	send('pointermove', 50, y ? 249 : 51, 'mouse');
	reply(0, { object: { ...object, ...title, rect: region } });
	await vi.waitFor(() => {
		const hint = document.querySelector<HTMLElement>('[data-picture-hover]');
		expect(hint?.style.getPropertyValue(edge)).toBe('10%');
	});
	for (const selector of ['[data-picture-mark]', '[data-picture-outline]']) {
		const mark = document.querySelector<HTMLElement>(selector);
		expect(mark?.style.top).toBe(y ? '90%' : '0%');
		expect(mark?.style.height).toBe('10%');
	}
});

it('가리키는 점의 자료는 떠난 뒤 숨기고 동시에 선택한 곳은 물체·빈 곳·드래그 순서를 보존한다', async () => {
	const { frame, questions, reply } = stage();
	const { send, tap, picked } = picker({ frame, canvas, picture });
	send('pointermove', 240, 150, 'mouse');
	reply(0, {});
	await vi.waitFor(() => expect(document.querySelector('[data-picture-hover]')?.textContent).toContain('규칙 30 · 20세대 · 52.7'));
	send('pointermove', 241, 150, 'mouse');
	send('pointerleave', 0, 150, 'mouse');
	reply(1, {});
	tap(240, 150);
	tap(140, 100);
	send('pointerdown', 40, 50);
	send('pointerup', 140, 100);
	expect(questions[2]).toEqual({ type: 'object-find', ...picture, serial: questions[2].serial, x: 640, y: 360, choice: 'touch' });
	expect(questions[4]).toMatchObject({ choice: 'area' });
	reply(4, {});
	reply(3, { object: null });
	reply(2, { object: null }, 'https://other.test');
	reply(2, {});
	await vi.waitFor(() => expect(picked).toHaveLength(3));
	expect(picked).toEqual([
		{ region: rect, object: { name: object.name, from: object.from, data: object.data, id: object.id } },
		{ region: { x: 300, y: 160, w: 40, h: 40 } },
		{ region: { x: 0, y: 0, w: 320, h: 180 } }
	]);
	expect(document.querySelector('[data-picture-hover]')).toBeNull();
});

it('장면의 진행도와 테마의 정지 자리, 응답의 일련번호까지 맞을 때만 표시한다', async () => {
	const { frame, reply, questions } = stage();
	const { tap, change, picked } = picker({ frame, canvas, scene: 'chart', progress: 0.5 });
	const scene = { type: 'picture-found', scene: 'chart', progress: 0.5 };
	tap(240, 150);
	expect(questions[0]).toMatchObject({ type: 'picture-find', scene: 'chart', progress: 0.5, ...canvas });
	for (const patch of [{ progress: 0.4 }, { scene: 'title' }, { serial: 100 }, { stop: 0 }]) reply(0, { ...scene, ...patch, object: null });
	reply(0, scene);
	await vi.waitFor(() => expect(picked[0]?.object?.name).toBe('점'));
	change({ stop: 0, progress: undefined, scene: undefined });
	tap(140, 100);
	expect(questions[1]).toMatchObject({ type: 'picture-find', stop: 0 });
	reply(1, { ...scene, stop: 1, object: null });
	reply(1, { ...scene, stop: 0 });
	await vi.waitFor(() => expect(picked[1]?.object?.name).toBe('점'));
});

it('같은 창에서 다시 읽거나, 시간이 지나거나, 도구가 닫힌 경우 빈 곳으로 바꿔서 표시하지 않는다', async () => {
	const { frame, reply } = stage();
	const { tap, close, picked, errors } = picker({ frame, canvas, picture });
	vi.useFakeTimers();
	try {
		tap(240, 150);
		frame.dispatchEvent(new Event('load'));
		reply(0, {});
		tap(140, 100);
		await vi.advanceTimersByTimeAsync(5000);
		expect(errors).toHaveLength(2);
		tap(140, 100);
		await close();
		reply(2, {});
		await vi.advanceTimersByTimeAsync(5000);
		expect(errors).toHaveLength(2);
		expect(picked).toEqual([]);
	} finally {
		vi.useRealTimers();
	}
});

it('두 답을 기다리는 동안 저장을 막고 선택을 모두 넘긴 뒤 한 번만 푼다', async () => {
	const { frame, reply } = stage();
	const events: (boolean | string)[] = [];
	const { tap } = picker({ frame, canvas, picture, onpending: (value) => events.push(value), onpick: () => events.push('선택') });
	tap(40, 50);
	tap(80, 90);
	expect(events).toEqual([true]);
	reply(0, {});
	await vi.waitFor(() => expect(events).toEqual([true, '선택']));
	reply(1, {});
	await vi.waitFor(() => expect(events).toEqual([true, '선택', '선택', false]));
});

it('그림을 누른 순간부터 영역을 넘길 때까지 대기가 끊기지 않으며 끌기를 취소하면 즉시 푼다', async () => {
	const { frame, reply } = stage();
	const events: (boolean | string)[] = [];
	const { send } = picker({ frame, canvas, picture, onpending: (value) => events.push(value), onpick: () => events.push('선택') });
	send('pointerdown', 40, 50);
	expect(events).toEqual([true]);
	send('pointermove', 80, 90);
	send('pointercancel', 80, 90);
	expect(events).toEqual([true, false]);
	send('pointerdown', 40, 50);
	send('pointermove', 80, 90);
	send('pointerup', 100, 120);
	expect(events).toEqual([true, false, true]);
	reply(0, { object: null });
	await vi.waitFor(() => expect(events).toEqual([true, false, true, '선택', false]));
});

it('정지 그림도 누르는 동안 대기를 알리며 영역 전달 직후에 바로 푼다', () => {
	const events: (boolean | string)[] = [];
	const { send } = picker({ onpending: (value) => events.push(value), onpick: () => events.push('선택') });
	send('pointerdown', 40, 50);
	expect(events).toEqual([true]);
	send('pointerup', 80, 90);
	expect(events).toEqual([true, '선택', false]);
});

it('그림 교체, 비활성화, 시간 초과와 도구 닫기 모두 대기를 풀고 늦은 답은 버린다', async () => {
	const { frame, reply } = stage();
	const events: boolean[] = [];
	const { tap, change, close, picked } = picker({ frame, canvas, picture, onpending: (value) => events.push(value) });
	vi.useFakeTimers();
	try {
		tap(40, 50);
		change({ picture: { ...picture, seq: 9 } });
		tap(40, 50);
		change({ disabled: true });
		change({ disabled: false, picture });
		tap(40, 50);
		await vi.advanceTimersByTimeAsync(5000);
		tap(40, 50);
		await close();
		for (let index = 0; index < 4; index++) reply(index, {});
		await vi.advanceTimersByTimeAsync(5000);
		expect(events).toEqual([true, false, true, false, true, false, true, false]);
		expect(picked).toEqual([]);
	} finally {
		vi.useRealTimers();
	}
});

const other = { ...object, id: '1-1', data: { ...object.data, 계열: '규칙 110' }, from: '/values/1/1' };

/** 키보드로 고를 수 있는 후보가 그림 덮개 안에 모두 나타난 뒤 찾는다. */
async function candidates() {
	await vi.waitFor(() => expect(document.querySelectorAll('[data-picture-candidate]')).toHaveLength(2));
	return document.querySelectorAll<HTMLButtonElement>('[data-picture-candidate]');
}

it('겹친 두 물체를 이름으로 가르고 하나를 고를 때까지 저장을 막은 뒤 원래 초점으로 돌아온다', async () => {
	const { frame, reply, questions } = stage();
	const events: boolean[] = [];
	const { input, send, picked } = picker({ frame, canvas, picture, onpending: (value) => events.push(value) });
	input.focus();
	send('pointerdown', 70, 70, 'mouse');
	send('pointerup', 70, 70, 'mouse');
	expect(questions[0]).toMatchObject({ choice: 'point' });
	reply(0, { candidates: [object, other] });
	const choices = await candidates();
	expect(document.querySelector('[data-picture-picker] [data-picture-choices]')).toBeTruthy();
	expect(document.querySelector('[data-picture-cancel]')?.textContent).toBe('선택 취소');
	expect(choices[0].textContent).toContain('규칙 30');
	expect(choices[1].textContent).toContain('규칙 110');
	expect(document.activeElement).toBe(choices[0]);
	expect(picked).toEqual([]);
	expect(events).toEqual([true]);
	choices[1].click();
	await vi.waitFor(() => expect(events).toEqual([true, false]));
	expect(picked.map((place) => place.object?.from)).toEqual(['/values/1/1']);
	expect(document.activeElement).toBe(input);
});

it('그림 아래 자리를 준 좁은 창은 덮개에 후보를 겹치지 않고 취소하거나 그림을 바꾸면 그 자리를 비운다', async () => {
	const { frame, reply } = stage();
	const below = vi.fn();
	const { input, tap, change, picked } = picker({ frame, canvas, picture, onchoices: below });
	input.focus();
	tap(80, 90);
	reply(0, { candidates: [object, other] });
	await vi.waitFor(() => expect(below).toHaveBeenCalledWith(expect.any(Function)));
	expect(document.querySelector('[data-picture-choices]')).toBeNull();
	window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
	expect(below).toHaveBeenLastCalledWith(null);
	expect(document.activeElement).toBe(input);
	tap(80, 90);
	reply(1, { candidates: [object, other] });
	await vi.waitFor(() => expect(below).toHaveBeenCalledTimes(3));
	change({ picture: { ...picture, seq: 8 } });
	expect(below).toHaveBeenLastCalledWith(null);
	expect(picked).toEqual([]);
});

it('터치 근접 후보는 Esc로 취소하고 원래 초점에 돌아오며 같은 물체만 중복되면 한 번에 고른다', async () => {
	const { frame, reply, questions } = stage();
	const events: boolean[] = [];
	const { input, tap, picked } = picker({ frame, canvas, picture, onpending: (value) => events.push(value) });
	input.focus();
	tap(80, 90);
	expect(questions[0]).toMatchObject({ choice: 'touch' });
	reply(0, { candidates: [object, { ...other, rect: { ...rect, x: 165 } }] });
	const choices = await candidates();
	const cancel = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' });
	choices[0].dispatchEvent(cancel);
	expect(cancel.defaultPrevented).toBe(true);
	await vi.waitFor(() => expect(events).toEqual([true, false]));
	expect(picked).toEqual([]);
	expect(document.activeElement).toBe(input);
	tap(80, 90);
	reply(1, { candidates: [object, object] });
	await vi.waitFor(() => expect(picked).toHaveLength(1));
	expect(document.querySelector('[data-picture-candidate]')).toBeNull();
});

it('마우스로는 그 자리에 겹친 물체만 묻고 옆 물체는 섞지 않는다', async () => {
	const { frame, reply } = stage();
	const { send, picked } = picker({ frame, canvas, picture });
	send('pointerdown', 70, 70, 'mouse');
	send('pointerup', 70, 70, 'mouse');
	reply(0, { candidates: [object, { ...other, rect: { ...rect, x: 165 } }] });
	await vi.waitFor(() => expect(picked[0]?.object?.id).toBe(object.id));
	expect(document.querySelector('[data-picture-candidate]')).toBeNull();
});

it('목록을 열고 그림을 다시 읽으면 선택을 버리고 대기를 풀며 다른 그림에 표시하지 않는다', async () => {
	const { frame, reply } = stage();
	const events: boolean[] = [];
	const { tap, errors, picked } = picker({ frame, canvas, picture, onpending: (value) => events.push(value) });
	tap(70, 70);
	reply(0, { candidates: [object, other] });
	const choices = await candidates();
	frame.dispatchEvent(new Event('load'));
	await vi.waitFor(() => expect(document.querySelector('[data-picture-choices]')).toBeNull());
	choices[0].click();
	expect(errors).toHaveLength(1);
	expect(events).toEqual([true, false]);
	expect(picked).toEqual([]);
});

it('앞서 누른 점의 후보가 뒤의 끌기를 끊지 않고 두 자리를 누른 순서로 넘긴다', async () => {
	const { frame, reply, questions } = stage();
	const events: boolean[] = [];
	const { send, tap, picked } = picker({ frame, canvas, picture, onpending: (value) => events.push(value) });
	tap(70, 70);
	send('pointerdown', 40, 50);
	send('pointermove', 140, 100);
	reply(0, { candidates: [object, other] });
	await new Promise((resolve) => setTimeout(resolve, 0));
	expect(document.querySelector('[data-picture-choices]')).toBeNull();
	send('pointerup', 140, 100);
	expect(questions[1]).toMatchObject({ choice: 'area' });
	reply(1, { object: null });
	const choices = await candidates();
	expect(events).toEqual([true]);
	expect(picked).toEqual([]);
	choices[0].click();
	await vi.waitFor(() => expect(events).toEqual([true, false]));
	expect(picked.map((place) => place.region)).toEqual([rect, { x: 0, y: 0, w: 320, h: 180 }]);
});
