/** 무대가 늦거나 답하지 않을 때 앞 요소의 값을 새로 고른 요소의 값처럼 남기지 않는지 본다. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { themeInspection } from './theme-inspect.svelte.ts';

const box = { x: 0, y: 0, w: 10, h: 10 };
const names = ['제목', '글'];
const guides = { margins: null, title: null, columns: null };
const pickedOf = (at: number) => ({ at, name: names[at], text: names[at], box, place: { kind: 'unknown' }, width: { kind: 'unknown' }, letters: null });

let changed = () => {};
beforeEach(() => {
	vi.useFakeTimers();
	vi.stubGlobal('ResizeObserver', function observer(callback: () => void) {
		changed = callback;
		return { observe() {}, disconnect() {} };
	});
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	document.body.replaceChildren();
});

function session() {
	const frame = document.createElement('iframe');
	document.body.append(frame);
	if (!frame.contentWindow) throw new Error('틀의 창이 없다');
	const source = frame.contentWindow;
	const sent = vi.spyOn(source, 'postMessage').mockImplementation(() => {});
	const inspection = themeInspection();
	const close = inspection.connect('a', { frame, stop: 0, canvas: { w: 1280, h: 720 } });
	const last = () => sent.mock.lastCall?.[0];
	const answer = (picked: object | null, serial = last().serial) => dispatchEvent(new MessageEvent('message', {
		origin: location.origin, source,
		data: { type: 'picture-inspected', serial, stop: 0, guides, elements: names.map((name) => ({ name, text: name, box })), picked }
	}));
	const resize = (width: number) => {
		Object.defineProperty(frame, 'clientWidth', { configurable: true, value: width });
		changed();
	};
	return { inspection, close, last, answer, resize };
}

it('새로 고른 요소의 답이 늦으면 앞 요소의 값을 거두고, 끝내 오지 않으면 실패를 알린 뒤 같은 요소를 다시 묻는다', () => {
	const { inspection, close, last, answer } = session();
	answer(null);
	inspection.pick({ at: 0 });
	answer(pickedOf(0));
	expect(inspection.of('a')?.picked).toMatchObject({ at: 0 });

	inspection.pick({ at: 1 });
	const late = last().serial;
	vi.advanceTimersByTime(400);
	expect(inspection.of('a')).toMatchObject({ picked: null });
	expect(inspection.failed).toBe(false);
	vi.advanceTimersByTime(5000);
	expect(inspection.failed).toBe(true);
	expect(inspection.of('a')).toBeUndefined();
	answer(pickedOf(1), late);
	expect(inspection.of('a')).toBeUndefined();
	expect(inspection.failed).toBe(true);

	inspection.retry();
	expect(inspection.failed).toBe(false);
	expect(last()).toMatchObject({ pick: { at: 1 } });
	answer(pickedOf(0), late);
	expect(inspection.of('a')).toBeUndefined();
	answer(pickedOf(1));
	expect(inspection.of('a')?.picked).toMatchObject({ at: 1 });
	vi.advanceTimersByTime(10_000);
	expect(inspection.failed).toBe(false);
	expect(inspection.of('a')?.picked).toMatchObject({ at: 1 });
	close();
});

it('실패한 뒤 다른 그림을 이으면 앞의 실패를 지우고 새로 묻는다', () => {
	const { inspection, close } = session();
	vi.advanceTimersByTime(6000);
	expect(inspection.failed).toBe(true);
	close();
	const other = document.createElement('iframe');
	document.body.append(other);
	const end = inspection.connect('b', { frame: other, stop: 1, canvas: { w: 1280, h: 720 } });
	expect(inspection.failed).toBe(false);
	end();
});

it('틀의 크기가 멎으면 고른 요소를 다시 묻고, 답을 기다리던 물음이 있으면 그것을 다시 묻는다', () => {
	const { inspection, close, last, answer, resize } = session();
	answer(null);
	inspection.pick({ at: 0 });
	answer(pickedOf(0));
	const before = last().serial;
	changed();
	vi.advanceTimersByTime(1000);
	expect(last().serial).toBe(before);

	resize(900);
	vi.advanceTimersByTime(100);
	resize(608);
	vi.advanceTimersByTime(100);
	expect(last().serial).toBe(before);
	vi.advanceTimersByTime(100);
	expect(last()).toMatchObject({ serial: before + 1, pick: { at: 0 } });
	answer({ ...pickedOf(0), box: { ...box, w: 20 } });
	expect(inspection.of('a')?.picked).toMatchObject({ at: 0, box: { w: 20 } });

	inspection.pick({ at: 1 });
	resize(700);
	vi.advanceTimersByTime(200);
	expect(last()).toMatchObject({ pick: { at: 1 } });
	answer(pickedOf(1));
	expect(inspection.of('a')?.picked).toMatchObject({ at: 1 });

	resize(640);
	close();
	const end = last().serial;
	vi.advanceTimersByTime(1000);
	expect(last().serial).toBe(end);
});
