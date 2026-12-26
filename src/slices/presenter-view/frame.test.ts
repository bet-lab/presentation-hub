import { afterEach, describe, expect, it } from 'vitest';
import { createStopFrame } from './frame.client.ts';

// jsdom 은 iframe 의 문서를 싣지 않고 load 도 보내지 않는다. 창에 캡처 창구를 달고 load 를 손으로 보낸다.

type Pending = { at: number; resolve(): void; reject(error: unknown): void };

/** 덱 카드 문서의 캡처 창구. 옮기기는 시험이 끝낸다 */
function fakeDeck(stops: number) {
	const seeks: Pending[] = [];
	const readiness: { resolve(): void; reject(error: unknown): void } = { resolve: () => undefined, reject: () => undefined };
	const ready = new Promise<void>((resolve, reject) => {
		readiness.resolve = resolve;
		readiness.reject = reject;
	});
	return {
		seeks,
		readiness,
		api: {
			stops: () => stops,
			seek: (at: number) => new Promise<void>((resolve, reject) => seeks.push({ at, resolve, reject })),
			ready: () => ready
		}
	};
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
	document.body.replaceChildren();
});

function frameIn() {
	const box = document.createElement('div');
	document.body.append(box);
	const frame = createStopFrame(box, 'https://hub.test/decks/sample/card', '지금 화면');
	const iframe = box.querySelector('iframe');
	if (iframe === null) throw new Error('iframe 이 없다');
	return {
		box,
		frame,
		iframe,
		load: (deck: unknown) => {
			if (deck !== undefined) Reflect.set(iframe.contentWindow ?? {}, '__deck', deck);
			iframe.dispatchEvent(new Event('load'));
		}
	};
}

describe('지금 화면과 다음 화면의 틀', () => {
	it('덱 카드 문서를 초점과 누름을 받지 않는 iframe 으로 한 번 띄운다', () => {
		const { box, iframe } = frameIn();
		expect(box.dataset.state).toBe('loading');
		expect([iframe.src, iframe.title, iframe.tabIndex, iframe.hasAttribute('inert'), iframe.getAttribute('aria-hidden')]).toEqual([
			'https://hub.test/decks/sample/card',
			'지금 화면',
			-1,
			true,
			'true'
		]);
	});

	it('창구가 없는 문서(404·503 의 글 문서)면 실패를 단다', () => {
		const { box, load } = frameIn();
		load(undefined);
		expect(box.dataset.state).toBe('failed');
	});

	it('싣기 전에 청한 자리는 첫 자리가 준비된 뒤에 옮기고, 옮긴 뒤 보였다고 단다', async () => {
		const { box, frame, load } = frameIn();
		const deck = fakeDeck(6);
		frame.show(2);
		load(deck.api);
		await settle();
		expect(deck.seeks).toEqual([]);
		deck.readiness.resolve();
		await settle();
		expect(deck.seeks.map((s) => s.at)).toEqual([2]);
		expect(box.dataset.state).toBe('loading');
		deck.seeks[0]?.resolve();
		await settle();
		expect(box.dataset.state).toBe('shown');
	});

	it('첫 자리가 준비에 실패해도 청한 자리로 옮긴다', async () => {
		const { frame, load } = frameIn();
		const deck = fakeDeck(6);
		load(deck.api);
		deck.readiness.reject(new Error('준비 실패'));
		frame.show(1);
		await settle();
		expect(deck.seeks.map((s) => s.at)).toEqual([1]);
	});

	it('보일 자리가 없으면(덱의 끝) 끝이라고 달고, 덱에 없는 자리면 실패를 단다', async () => {
		const { box, frame, load } = frameIn();
		const deck = fakeDeck(3);
		load(deck.api);
		deck.readiness.resolve();
		await settle();
		frame.show(null);
		expect(box.dataset.state).toBe('end');
		frame.show(3);
		expect(box.dataset.state).toBe('failed');
		expect(deck.seeks).toEqual([]);
	});

	it('같은 자리를 다시 청하면 옮기지 않고, 실패한 뒤에는 다시 옮긴다', async () => {
		const { box, frame, load } = frameIn();
		const deck = fakeDeck(6);
		load(deck.api);
		deck.readiness.resolve();
		await settle();
		frame.show(1);
		frame.show(1);
		expect(deck.seeks.length).toBe(1);
		deck.seeks[0]?.reject(new Error('옮기지 못했다'));
		await settle();
		expect(box.dataset.state).toBe('failed');
		frame.show(1);
		expect(deck.seeks.length).toBe(2);
	});

	it('늦게 끝난 앞 옮기기의 결과는 버린다: 밀려난 실패도, 새 옮기기가 실패한 뒤의 성공도', async () => {
		const { box, frame, load } = frameIn();
		const deck = fakeDeck(6);
		load(deck.api);
		deck.readiness.resolve();
		await settle();
		frame.show(1);
		frame.show(2);
		deck.seeks[1]?.resolve();
		await settle();
		expect(box.dataset.state).toBe('shown');
		deck.seeks[0]?.reject({ name: 'seek-superseded' });
		await settle();
		expect(box.dataset.state).toBe('shown');

		frame.show(3);
		frame.show(4);
		deck.seeks[3]?.reject(new Error('옮기지 못했다'));
		await settle();
		expect(box.dataset.state).toBe('failed');
		deck.seeks[2]?.resolve();
		await settle();
		expect(box.dataset.state).toBe('failed');
	});

	it('옮기는 동안 끝을 청하면, 늦게 끝난 앞 옮기기가 끝 표시를 덮지 않는다', async () => {
		const { box, frame, load } = frameIn();
		const deck = fakeDeck(6);
		load(deck.api);
		deck.readiness.resolve();
		await settle();
		frame.show(5);
		expect(deck.seeks.map((s) => s.at)).toEqual([5]);
		frame.show(null);
		expect(box.dataset.state).toBe('end');
		const late = deck.seeks[0];
		if (late === undefined) throw new Error('옮기기가 없다');
		late.resolve();
		await settle();
		expect(box.dataset.state).toBe('end');
	});

	it('끝에서 되돌아오면 옮기기가 끝나기 전에 끝 표시부터 거둔다', async () => {
		const { box, frame, load } = frameIn();
		const deck = fakeDeck(6);
		load(deck.api);
		deck.readiness.resolve();
		await settle();
		frame.show(null);
		expect(box.dataset.state).toBe('end');
		frame.show(2);
		expect(deck.seeks.map((s) => s.at)).toEqual([2]);
		expect(box.dataset.state).toBe('loading');
		deck.seeks[0]?.resolve();
		await settle();
		expect(box.dataset.state).toBe('shown');
	});

	it('닫으면 iframe 을 거두고, 그 뒤에 끝난 옮기기는 상태를 바꾸지 않는다', async () => {
		const { box, frame, load } = frameIn();
		const deck = fakeDeck(6);
		load(deck.api);
		deck.readiness.resolve();
		await settle();
		frame.show(1);
		frame.close();
		expect(box.querySelector('iframe')).toBeNull();
		deck.seeks[0]?.resolve();
		await settle();
		expect(box.dataset.state).toBe('loading');
	});
});
