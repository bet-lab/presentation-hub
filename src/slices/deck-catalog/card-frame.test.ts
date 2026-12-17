import { describe, expect, it } from 'vitest';
import { watchFrame } from './card-frame.client.ts';
import { FrameDrawn, FrameFailed, type FrameOutcome } from './card-picture.model.ts';

/** ready() 를 밖에서 풀고 거절하는 캡처 창구 */
const heldDeck = (): { deck: { ready(): Promise<void> }; resolve(): void; reject(error: Error): void } => {
	let resolve = (): void => {};
	let reject: (error: Error) => void = () => {};
	const pending = new Promise<void>((ok, fail) => {
		resolve = ok;
		reject = fail;
	});
	return { deck: { ready: () => pending }, resolve, reject };
};

/** 카드의 iframe 대역. contentWindow 를 바꿔 끼우고 load 를 보낸다 */
const fakeFrame = (): EventTarget & { contentWindow: unknown; load(win: unknown): void } => {
	const target: EventTarget & { contentWindow: unknown } = Object.assign(new EventTarget(), { contentWindow: null });
	return Object.assign(target, {
		load: (win: unknown) => {
			target.contentWindow = win;
			target.dispatchEvent(new Event('load'));
		}
	});
};

const cardWindow = (deck: unknown): unknown => ({ location: { href: 'http://hub.test/decks/a/card' }, __deck: deck });

/** 마이크로태스크를 다 돌린다 */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

const watched = (frame: ReturnType<typeof fakeFrame>): { outcomes: FrameOutcome[]; stop: () => void } => {
	const outcomes: FrameOutcome[] = [];
	const stop = watchFrame(frame, (outcome) => outcomes.push(outcome));
	return { outcomes, stop };
};

describe('카드의 iframe 이 그렸는지 알기', () => {
	it('load 뒤에 그 문서의 __deck.ready() 가 풀리면 그렸다', async () => {
		const frame = fakeFrame();
		const { outcomes } = watched(frame);
		const held = heldDeck();
		frame.load(cardWindow(held.deck));
		await settle();
		expect(outcomes).toEqual([]);
		held.resolve();
		await settle();
		expect(outcomes).toHaveLength(1);
		expect(outcomes[0]).toBeInstanceOf(FrameDrawn);
	});

	it('ready() 가 거절하면 못 그렸다', async () => {
		const frame = fakeFrame();
		const { outcomes } = watched(frame);
		const held = heldDeck();
		frame.load(cardWindow(held.deck));
		held.reject(Object.assign(new Error('그리지 못했다'), { name: 'deck-rejected' }));
		await settle();
		expect(outcomes).toHaveLength(1);
		expect(outcomes[0]).toBeInstanceOf(FrameFailed);
	});

	it('문서에 __deck 이 없거나(404·503 의 글 문서) 꼴이 틀리거나 ready 가 던지면 못 그렸다', async () => {
		for (const deck of [undefined, null, {}, { ready: 'yes' }, { ready: () => undefined }, { ready: () => { throw new Error('던짐'); } }]) {
			const frame = fakeFrame();
			const { outcomes } = watched(frame);
			frame.load(cardWindow(deck));
			await settle();
			expect(outcomes, JSON.stringify(deck)).toHaveLength(1);
			expect(outcomes[0], JSON.stringify(deck)).toBeInstanceOf(FrameFailed);
		}
	});

	it('창을 읽지 못해도 못 그렸다', async () => {
		const frame = fakeFrame();
		const { outcomes } = watched(frame);
		frame.load(null);
		await settle();
		expect(outcomes).toHaveLength(1);
		expect(outcomes[0]).toBeInstanceOf(FrameFailed);
	});

	it('문서의 창을 읽다가 던지면 못 그린 것으로 알린다', async () => {
		// 다른 출처의 문서(브라우저의 연결 오류 문서 등)를 띄운 창은 속성을 읽으면 던진다
		const foreign = new Proxy(
			{},
			{
				get: () => {
					throw new DOMException('다른 출처의 창이다', 'SecurityError');
				}
			}
		);
		const frame = fakeFrame();
		const { outcomes } = watched(frame);
		frame.load(foreign);
		await settle();
		expect(outcomes).toHaveLength(1);
		expect(outcomes[0]).toBeInstanceOf(FrameFailed);

		// 빈 문서 판정은 지났는데 창구를 읽다가 던져도 못 그렸다
		const late = fakeFrame();
		const seen = watched(late);
		late.load({ location: { href: 'http://hub.test/decks/a/card' }, get __deck(): unknown { throw new DOMException('다른 출처의 창이다', 'SecurityError'); } });
		await settle();
		expect(seen.outcomes).toHaveLength(1);
		expect(seen.outcomes[0]).toBeInstanceOf(FrameFailed);
	});

	it('src 를 싣기 전의 빈 문서(about:blank)의 load 는 보지 않는다', async () => {
		const frame = fakeFrame();
		const { outcomes } = watched(frame);
		frame.load({ location: { href: 'about:blank' } });
		await settle();
		expect(outcomes).toEqual([]);
	});

	it('기다리는 동안 그만 보면(자리를 잃음, 화면을 떠남) 그 결과를 버린다', async () => {
		const frame = fakeFrame();
		const { outcomes, stop } = watched(frame);
		const held = heldDeck();
		frame.load(cardWindow(held.deck));
		stop();
		held.resolve();
		await settle();
		expect(outcomes).toEqual([]);
		// 그만 본 뒤의 load 도 보지 않는다
		frame.load(cardWindow(heldDeck().deck));
		await settle();
		expect(outcomes).toEqual([]);
	});

	it('문서가 다시 읽히면 앞 문서의 늦은 결과는 버리고 새 문서의 결과만 쓴다', async () => {
		const frame = fakeFrame();
		const { outcomes } = watched(frame);
		const first = heldDeck();
		const second = heldDeck();
		frame.load(cardWindow(first.deck));
		frame.load(cardWindow(second.deck));
		second.resolve();
		await settle();
		first.reject(new Error('앞 문서'));
		await settle();
		expect(outcomes).toHaveLength(1);
		expect(outcomes[0]).toBeInstanceOf(FrameDrawn);
	});
});
