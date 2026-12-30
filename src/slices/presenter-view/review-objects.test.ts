import { afterEach, expect, it, vi } from 'vitest';
import { PresenterDeck } from './boot.model.ts';
import { readPresenterBoot } from './boot.wire.ts';
import { cardLookup, type LookUp, type Pick } from './review-objects.client.ts';
import { pinPicker, type RequestPins } from './review-pins.client.ts';

const region = { x: 10, y: 20, w: 40, h: 40 };
const first = { region, object: { name: '점', data: { 값: '52.7' }, from: '/values/0' } };
const second = { region, object: { name: '선', data: { 값: '48' }, from: '/values/1' } };
const target = { at: 1, segment: 0, segmentId: 'first', beat: 1, progress: 0.5 };
const size = { w: 1280, h: 720 };
const pins: RequestPins = {
	markName: (n) => String.fromCodePoint(0x245f + n),
	nextNumber: (text) => {
		const count = text.match(/[①-⑳]/gu)?.length ?? 0;
		return count >= 20 ? null : count + 1;
	},
	region: (_, start, end) => end ? { ...start, w: end.x - start.x, h: end.y - start.y } : region,
	objectCaption: (object) => object.name + ' · ' + object.data?.값,
	objects: () => [first]
};
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const preview = () => {
	const node = document.createElement('div');
	node.append(document.createElement('img'));
	document.body.append(node);
	return node;
};

function deckFor(frame = '/decks/demo/card', signed = true) {
	const deck = readPresenterBoot(JSON.stringify({
		mode: 'presenter', canvas: size, title: '제목', tag: '"' + 'b'.repeat(64) + '"', screen: 'c'.repeat(64), frame,
		stops: [0, 1].map((beat) => ({
			segment: 0, beat, notes: '다른 사람에게 보낼 수 없는 노트', beatNotes: null, anchor: { id: 'first', progress: beat / 2 }
		})),
		...(signed && { requestPictures: { first: 'a'.repeat(64) } })
	}), window.location.href);
	if (!(deck instanceof PresenterDeck)) throw new Error('덱을 읽지 못했다.');
	return deck;
}

afterEach(() => {
	vi.restoreAllMocks();
	document.body.replaceChildren();
});

it('이전 문서·사본은 조회하지 않고 잘못된 멈춤점은 카드도 만들지 않는다', async () => {
	const root = preview();
	const current = vi.fn(async () => true);
	for (const deck of [deckFor(undefined, false), deckFor('/decks/demo/card?copy=earlier')]) {
		expect(cardLookup(root, deck, target, pins, current)).toBeUndefined();
	}
	const lookup = cardLookup(root, deckFor(), { ...target, progress: 0 }, pins, current);
	expect(await lookup?.({ x: 2, y: 3 }, false, new AbortController().signal)).toBeNull();
	expect(root.querySelector('iframe')).toBeNull();
	expect(current).not.toHaveBeenCalled();
});

it.each(['성공', '자리 수 불일치', '채비 실패', '변경', '판 미확인', '취소', '카드 만료', '만료와 변경'])('선택한 자리만 별도 카드에서 확인하고 거둔다 — %s', async (mode) => {
	const root = preview();
	const history: string[] = [];
	const read = vi.fn(pins.objects);
	const lookup = cardLookup(root, deckFor(), target, { ...pins, objects: read }, async () =>
		mode.endsWith('변경') ? 'changed' : mode !== '판 미확인');
	if (!lookup) throw new Error('카드 조회를 할 수 없다.');
	expect(root.querySelector('iframe')).toBeNull();
	const controller = new AbortController();
	const pending = lookup({ x: 17, y: 21 }, true, controller.signal);
	const frame = root.querySelector<HTMLIFrameElement>('.ph-review-lookup');
	const player = frame?.contentWindow;
	if (!frame || !player) throw new Error('카드가 열리지 않았다.');
	expect([frame.tabIndex, frame.hasAttribute('inert'), frame.getAttribute('aria-hidden')]).toEqual([-1, true, 'true']);
	const post = vi.spyOn(player, 'postMessage').mockImplementation(() => {});
	if (mode.includes('만료')) {
		const expired = player.document.createElement('meta');
		expired.name = 'ph-card-expired';
		player.document.append(expired);
	}
	Reflect.set(player, '__deck', {
		ready: async () => {
			history.push('ready');
			if (mode === '채비 실패') throw new Error('실패');
		},
		stops: () => mode === '자리 수 불일치' ? 1 : 2,
		seek: async (at: number) => { history.push('seek ' + at); }
	});
	frame.dispatchEvent(new Event('load'));
	await flush();
	if (mode === '성공' || mode === '취소') {
		expect(history).toEqual(['ready', 'seek 1', 'ready']);
		const expected = { serial: expect.any(Number), stop: 1, progress: 0.5 };
		expect(post).toHaveBeenCalledWith({ type: 'picture-find', ...size, ...expected, x: 17, y: 21, choice: 'touch' }, location.origin);
		const data = { type: 'picture-found' };
		const reply = (origin: string, source: Window) => window.dispatchEvent(new MessageEvent('message', { origin, source, data }));
		reply('https://elsewhere.example', player);
		reply(location.origin, window);
		expect(read).not.toHaveBeenCalled();
		if (mode === '취소') controller.abort();
		reply(location.origin, player);
		if (mode === '성공') expect(read).toHaveBeenCalledWith(size, data, expected);
		else expect(read).not.toHaveBeenCalled();
	} else expect(post).not.toHaveBeenCalled();
	const changed = mode.endsWith('변경') || mode === '자리 수 불일치';
	expect(await pending).toEqual(mode === '성공' ? [first] : changed ? 'changed' : null);
	expect(root.querySelector('iframe')).toBeNull();
	expect(root.querySelector('img')).not.toBeNull();
});

function pickerWith(lookup?: LookUp) {
	const onState = vi.fn();
	const picker = pinPicker(preview(), size, pins, lookup, onState);
	const { surface } = picker;
	document.body.append(picker.cancel, picker.choices, picker.undo, picker.captions);
	surface.setPointerCapture = vi.fn();
	vi.spyOn(surface, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 640, 360));
	const point = (type: string, x = 20, y = 40) => surface.dispatchEvent(new PointerEvent(type, {
		clientX: x, clientY: y, pointerId: 2, pointerType: 'touch', isPrimary: true
	}));
	const tap = async () => {
		point('pointerdown');
		point('pointerup');
		point('lostpointercapture');
		await flush();
	};
	return { ...picker, point, tap, onState };
}

it('선택이 비었을 때는 물체를 찾을 수 있는 그림에서만 대상이라고 안내한다', () => {
	expect(pickerWith().summary.textContent).toBe('선택한 영역 없음');
	const p = pickerWith(async () => []);
	expect(p.summary.textContent).toBe('선택한 대상 없음');
	p.surface.click();
	expect(p.summary.textContent).toBe('선택한 영역 ①');
	expect(p.undo.textContent).toBe('마지막 영역 취소');
	p.undo.click();
	expect(p.summary.textContent).toBe('선택한 대상 없음');
});

it('끌기와 키보드에는 영역만 남기고 누른 빈 곳과 응답 실패를 구별한다', async () => {
	const lookup = vi.fn<LookUp>().mockResolvedValueOnce([]).mockResolvedValueOnce(null);
	const p = pickerWith(lookup);
	p.point('pointerdown');
	expect(p.onState).toHaveBeenLastCalledWith('waiting');
	p.point('pointercancel');
	expect(p.onState).toHaveBeenLastCalledWith('ready');
	p.point('pointerdown');
	p.point('pointermove', 70, 80);
	p.point('pointerup', 70, 80);
	p.surface.click();
	expect(lookup).not.toHaveBeenCalled();
	await p.tap();
	expect(p.list).toEqual([
		{ n: 1, region: { x: 40, y: 80, w: 100, h: 80 } }, { n: 2, region }, { n: 3, region }
	]);
	await p.tap();
	expect(p.summary.textContent).toContain('다시 누르거나');
	expect(p.list).toHaveLength(3);
	p.undo.click();
	expect(p.summary.textContent).toBe('선택한 영역 ① ②');
});

it.each([
	[200, 0, 400, 1], [0, 80, 1, 160], [4, 0, 8, 1], [3, 3, 6, 6]
])('놓을 때까지 화면에서 %d×%dpx 움직이면 물체 대신 영역이 남는다', (dx, dy, w, h) => {
	const lookup = vi.fn<LookUp>().mockResolvedValue([first]);
	const p = pickerWith(lookup);
	p.point('pointerdown');
	p.point('pointerup', 20 + dx, 40 + dy);
	expect(lookup).not.toHaveBeenCalled();
	expect(p.list).toEqual([{ n: 1, region: { x: 40, y: 80, w, h } }]);
	expect(p.onState).toHaveBeenLastCalledWith('ready');
});

it('한 번 끌고 출발점으로 돌아오면 한 칸짜리 영역이 남고, 누름 취소는 다음 선택에 영향을 주지 않는다', async () => {
	const lookup = vi.fn<LookUp>().mockResolvedValue([first]);
	const p = pickerWith(lookup);
	p.point('pointerdown');
	p.point('pointermove', 24, 40);
	expect(p.surface.querySelector('.ph-review-region')).not.toBeNull();
	p.point('pointermove');
	p.point('pointerup');
	expect(p.list).toEqual([{ n: 1, region: { x: 40, y: 80, w: 1, h: 1 } }]);
	p.point('pointerdown');
	p.point('pointermove', 20, 50);
	p.point('lostpointercapture');
	p.point('pointerup');
	expect(lookup).not.toHaveBeenCalled();
	await p.tap();
	expect(p.list[1]).toEqual({ n: 2, ...first });
});

it.each([[2, 2], [3, 2]])('축소한 그림에서 %d×%dpx 흔들린 터치는 누른 자리의 물체를 찾는다', async (dx, dy) => {
	const lookup = vi.fn<LookUp>().mockResolvedValue([first]);
	const p = pickerWith(lookup);
	vi.mocked(p.surface.getBoundingClientRect).mockReturnValue(new DOMRect(0, 0, 320, 180));
	p.point('pointerdown');
	p.point('pointermove', 20 + dx, 40 + dy);
	expect(p.surface.querySelector('.ph-review-region')).toBeNull();
	p.point('pointerup', 20 + dx, 40 + dy);
	await flush();
	expect(lookup).toHaveBeenCalledWith({ x: 80, y: 160 }, true, expect.any(AbortSignal));
	expect(p.list).toEqual([{ n: 1, ...first }]);
});

it('판이 바뀌면 앞선 번호를 남기고 새 선택과 전송을 막는다', async () => {
	const lookup = vi.fn<LookUp>().mockResolvedValueOnce([first]).mockResolvedValue('changed');
	const p = pickerWith(lookup);
	await p.tap();
	await p.tap();
	expect(p.summary.textContent).toContain('새로 표시');
	expect(p.summary.textContent).not.toContain('끌어');
	expect(p.help.hidden).toBe(true);
	expect(p.surface.disabled).toBe(true);
	expect(p.onState).toHaveBeenLastCalledWith('changed');
	expect(p.cancelPick()).toBe(false);
	p.point('pointerdown');
	p.point('pointerup', 80, 100);
	p.surface.click();
	p.undo.click();
	expect(p.list).toEqual([{ n: 1, ...first }]);
	expect(p.captions.textContent).toBe('① 점 · 52.7');
});

it('겹친 후보와 조회 중에는 보내지 않는다. 선택을 취소해도 앞선 번호가 남는다', async () => {
	const lookup = vi.fn<LookUp>().mockResolvedValueOnce([first]).mockResolvedValue([first, second]);
	const p = pickerWith(lookup);
	await p.tap();
	expect(p.captions.textContent).toBe('① 점 · 52.7');
	expect(p.summary.textContent).toBe('선택한 대상 ①');
	expect(p.undo.textContent).toBe('마지막 대상 취소');
	expect(p.waiting()).toBe(false);
	await p.tap();
	expect(p.waiting()).toBe(true);
	expect(p.onState).toHaveBeenLastCalledWith('waiting');
	expect(p.choices.querySelectorAll('button')).toHaveLength(2);
	const old = p.choices.querySelector('button');
	p.cancel.click();
	expect(p.waiting()).toBe(false);
	await p.tap();
	old?.click();
	expect(p.list).toEqual([{ n: 1, ...first }]);
	p.choices.querySelectorAll('button')[1].click();
	expect(p.list).toEqual([{ n: 1, ...first }, { n: 2, ...second }]);
	expect(p.captions.textContent).toContain('② 선 · 48');
	expect(p.onState).toHaveBeenLastCalledWith('ready');
	expect(p.cancelPick()).toBe(false);
});

it('조회의 취소와 창을 닫은 뒤 늦게 온 답은 다시 고른 대상이나 다음 초안에 끼어들지 않는다', async () => {
	const old = Promise.withResolvers<Pick[]>();
	const late = Promise.withResolvers<Pick[]>();
	const lookup = vi.fn<LookUp>().mockReturnValueOnce(old.promise).mockResolvedValueOnce([second]).mockReturnValueOnce(late.promise);
	const p = pickerWith(lookup);
	await p.tap();
	expect(p.waiting()).toBe(true);
	expect(p.cancelPick()).toBe(true);
	expect(lookup.mock.calls[0][2].aborted).toBe(true);
	await p.tap();
	old.resolve([first]);
	await flush();
	expect(p.list).toEqual([{ n: 1, ...second }]);
	await p.tap();
	p.close();
	expect(lookup.mock.calls[2][2].aborted).toBe(true);
	late.resolve([first]);
	await flush();
	expect(p.list).toEqual([{ n: 1, ...second }]);
	expect(p.surface.disabled).toBe(true);
});

it('20개를 다 썼으면 조회도 보내지 않으며 마지막 영역을 취소한 뒤 다시 붙일 수 있다', async () => {
	const lookup = vi.fn<LookUp>().mockResolvedValue([first]);
	const p = pickerWith(lookup);
	for (let i = 0; i < 20; i++) p.surface.click();
	await p.tap();
	expect(lookup).not.toHaveBeenCalled();
	expect(p.summary.textContent).toContain('20개까지');
	p.undo.click();
	await p.tap();
	expect(p.list).toHaveLength(20);
	expect(p.list.at(-1)).toEqual({ n: 20, ...first });
	expect(p.summary.textContent).not.toContain('20개까지');
	const selected = p.summary.textContent;
	await p.tap();
	expect(lookup).toHaveBeenCalledTimes(1);
	expect(p.summary.textContent).toBe(selected + ' · 20개까지 표시할 수 있습니다.');
	expect(p.captions.textContent).toBe('⑳ 점 · 52.7');
	p.undo.click();
	expect(p.undo.textContent).toBe('마지막 영역 취소');
	expect(p.captions.hidden).toBe(true);
});

it('모서리의 작은 점과 양옆의 긴 물체는 반대쪽에 번호를 두고 실제 물체의 둘레를 바꾸지 않는다', async () => {
	const corners = [
		{ x: 0, y: 0, w: 8, h: 9 }, { x: 1272, y: 711, w: 8, h: 9 },
		{ x: 0, y: 0, w: 24, h: 720 }, { x: 1256, y: 0, w: 24, h: 720 }
	];
	let index = 0;
	const p = pickerWith(async () => [{ ...first, region: corners[index++] }]);
	for (const corner of corners) {
		await p.tap();
		expect(p.list.at(-1)?.region).toEqual(corner);
	}
	const boxes = [...p.surface.querySelectorAll<HTMLElement>('.ph-review-region')];
	expect(boxes.map((box) => box.dataset.label)).toEqual(['bottom', 'top', 'right', 'left']);
	expect(boxes.map((box) => box.textContent)).toEqual(['①', '②', '③', '④']);
	expect(boxes[1].style.getPropertyValue('--ph-pin-x')).toBe('99.375cqw');
	expect(boxes[1].style.getPropertyValue('--ph-pin-y')).toBe('98.75cqh');
});
