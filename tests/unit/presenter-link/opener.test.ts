import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { acceptPresenter, connectToOpener, type Link } from '#lib/engine/presenter-link/opener.ts';
import type { LinkMessage, PresenterState } from '#lib/engine/presenter-link/protocol.ts';

const TOKEN = 'tok';
const state = (rev: number): PresenterState => ({ restart: 'r', rev, at: 0, time: 0, elapsedMs: 0, total: 3 });
const cmd = (seq: number): LinkMessage => ({ t: 'cmd', cmd: { win: 'w', seq, restart: 'r', kind: 'next' } });

// 가짜 창: postMessage 가 받는 창 쪽에서 MessageEvent(ports 포함)로 도착한다.
type FakeWindow = Window & { opener: Window | null };
function fakeWindow(): FakeWindow {
	const w = new EventTarget() as unknown as FakeWindow;
	w.opener = null;
	(w as unknown as { postMessage: unknown }).postMessage = (
		data: unknown,
		_origin: string,
		ports: MessagePort[] = []
	) => {
		queueMicrotask(() => w.dispatchEvent(new MessageEvent('message', { data, ports })));
	};
	return w;
}

// 실제 MessagePort 전달은 가짜 시계와 무관하게 비동기다. 타이머를 0ms 만큼 돌려 대기 중인 일을 끝낸다.
const settle = async () => {
	for (let i = 0; i < 3; i++) await vi.advanceTimersByTimeAsync(0);
};

let teardown: Array<() => void> = [];
beforeEach(() => {
	vi.useFakeTimers();
});
afterEach(() => {
	for (const f of teardown) f();
	teardown = [];
	vi.useRealTimers();
	vi.restoreAllMocks();
});

function setup() {
	const presentation = fakeWindow();
	const presenter = fakeWindow();
	presenter.opener = presentation;
	const log = {
		links: [] as Link[],
		presentMsgs: [] as LinkMessage[],
		opens: [] as Array<{ l: Link; first: PresenterState }>,
		presenterMsgs: [] as LinkMessage[],
		lost: 0
	};
	teardown.push(
		acceptPresenter(presentation, TOKEN, {
			link: (l) => log.links.push(l),
			message: (m) => log.presentMsgs.push(m)
		})
	);
	const startPresenter = () =>
		teardown.push(
			connectToOpener(presenter, TOKEN, {
				open: (l, first) => log.opens.push({ l, first }),
				message: (m) => log.presenterMsgs.push(m),
				lost: () => {
					log.lost++;
				}
			})
		);
	return { presentation, presenter, log, startPresenter };
}

describe('presenter link', () => {
	it('handshake runs ack → ack → state, and nothing flows before the second ack', async () => {
		const presentation = fakeWindow();
		teardown.push(
			acceptPresenter(presentation, TOKEN, {
				// 앱은 link 를 받자마자 상태를 보낸다. 그래도 둘째 ack 전에는 나가지 않아야 한다.
				link: (l) => l.send({ t: 'state', state: state(1) }),
				message: () => {}
			})
		);
		// 발표자 보기 쪽을 손으로 흉내 내 포트에 오가는 모든 메시지를 기록한다
		const ch = new MessageChannel();
		teardown.push(() => {
			ch.port1.close();
			ch.port2.close();
		});
		const received: LinkMessage[] = [];
		ch.port1.onmessage = (e) => received.push(e.data as LinkMessage);
		presentation.postMessage({ ph: 'presenter-link', v: 1, token: TOKEN }, '*', [ch.port2] as never);
		await vi.advanceTimersByTimeAsync(5000);
		await settle();
		expect(received).toEqual([{ t: 'ack' }]);
		ch.port1.postMessage({ t: 'ack' });
		await settle();
		expect(received.map((m) => m.t)).toEqual(['ack', 'state']);
	});

	it('the presenter side calls open only after the first state, and sends no command before it', async () => {
		const { log, startPresenter } = setup();
		startPresenter();
		await settle();
		// 발표 화면은 link 를 받았지만 상태를 보내기 전이라 발표자 보기는 열리지 않았다
		expect(log.links).toHaveLength(1);
		expect(log.opens).toHaveLength(0);
		log.links[0].send({ t: 'state', state: state(1) });
		await settle();
		expect(log.opens).toHaveLength(1);
		expect(log.opens[0].first.rev).toBe(1);
		expect(log.presentMsgs).toEqual([]);
		log.opens[0].l.send(cmd(1));
		await settle();
		expect(log.presentMsgs).toEqual([cmd(1)]);
	});

	// 설계 9.1절: 그 포트에서 ack 를 주고받은 뒤에만 상태와 명령이 오간다. 발표자 보기는 첫 ack 를 받아 답하기 전에 온
	// 상태로 열리지 않는다.
	it('the presenter side ignores a state that comes before the opening ack, and opens after the handshake', async () => {
		const presentation = fakeWindow();
		const presenter = fakeWindow();
		presenter.opener = presentation;
		// 발표 화면 쪽을 손으로 흉내 내 제안의 포트를 잡는다
		const ports: MessagePort[] = [];
		presentation.addEventListener('message', (e) => {
			const port = (e as MessageEvent).ports[0];
			if (port) ports.push(port);
		});
		teardown.push(() => {
			for (const p of ports) p.close();
		});
		const opens: PresenterState[] = [];
		const messages: LinkMessage[] = [];
		teardown.push(
			connectToOpener(presenter, TOKEN, {
				open: (_l, first) => opens.push(first),
				message: (m) => messages.push(m),
				lost: () => {}
			})
		);
		await settle();
		expect(ports).toHaveLength(1);
		const port = ports[0]!;
		const received: LinkMessage[] = [];
		port.onmessage = (e) => received.push(e.data as LinkMessage);

		port.postMessage({ t: 'state', state: state(1) } satisfies LinkMessage);
		port.postMessage(cmd(1));
		await settle();
		expect(opens).toEqual([]);
		expect(messages).toEqual([]);
		expect(received).toEqual([]);

		port.postMessage({ t: 'ack' } satisfies LinkMessage);
		await settle();
		expect(received).toEqual([{ t: 'ack' }]);
		expect(opens).toEqual([]);
		// ack 를 주고받았어도 열리기 전의 명령은 받지 않는다
		port.postMessage(cmd(2));
		port.postMessage({ t: 'state', state: state(2) } satisfies LinkMessage);
		await settle();
		expect(opens.map((s) => s.rev)).toEqual([2]);
		expect(messages).toEqual([]);
	});

	it('ignores an offer with the wrong token', async () => {
		const presentation = fakeWindow();
		const presenter = fakeWindow();
		presenter.opener = presentation;
		const links: Link[] = [];
		teardown.push(acceptPresenter(presentation, TOKEN, { link: (l) => links.push(l), message: () => {} }));
		teardown.push(connectToOpener(presenter, 'other', { open: () => {}, message: () => {}, lost: () => {} }));
		await vi.advanceTimersByTimeAsync(3000);
		expect(links).toHaveLength(0);
	});

	it('replaces the old link when a new offer arrives', async () => {
		const { presentation, log, startPresenter } = setup();
		startPresenter();
		await settle();
		log.links[0].send({ t: 'state', state: state(1) });
		await settle();
		const first = log.links[0];
		expect(first.open).toBe(true);
		const other = fakeWindow();
		other.opener = presentation;
		teardown.push(connectToOpener(other, TOKEN, { open: () => {}, message: () => {}, lost: () => {} }));
		await settle();
		expect(log.links).toHaveLength(2);
		expect(first.open).toBe(false);
		expect(log.links[1].open).toBe(true);
	});

	it('an idle link stays open for 10 s of fake time without re-offering', async () => {
		const { log, startPresenter } = setup();
		startPresenter();
		await settle();
		log.links[0].send({ t: 'state', state: state(1) });
		await vi.advanceTimersByTimeAsync(10_000);
		await settle();
		expect(log.lost).toBe(0);
		expect(log.opens).toHaveLength(1);
		expect(log.links).toHaveLength(1); // 다시 제안하지 않았다
		expect(log.opens[0].l.open).toBe(true);
	});

	it('declares the link lost after quietMs without state and re-offers every retryMs', async () => {
		const { log, startPresenter } = setup();
		startPresenter();
		await settle();
		log.links[0].send({ t: 'state', state: state(1) });
		await settle();
		log.links[0].close(); // 발표 화면이 사라졌다: 심장박동이 멈춘다
		await vi.advanceTimersByTimeAsync(3000);
		await settle();
		expect(log.lost).toBe(1);
		expect(log.opens[0].l.open).toBe(false);
		// 끊긴 동안 retryMs 마다 새 채널로 다시 제안하고, 발표 화면은 새 link 를 받는다
		const before = log.links.length;
		await vi.advanceTimersByTimeAsync(1000);
		await settle();
		expect(log.links.length).toBe(before + 1);
		await vi.advanceTimersByTimeAsync(1000);
		await settle();
		expect(log.links.length).toBe(before + 2);
	});

	it('drops commands pressed while lost; they are not applied after relinking', async () => {
		const { log, startPresenter } = setup();
		startPresenter();
		await settle();
		log.links[0].send({ t: 'state', state: state(1) });
		await settle();
		const old = log.opens[0].l;
		log.links[0].close();
		await vi.advanceTimersByTimeAsync(3000);
		await settle();
		expect(log.lost).toBe(1);
		old.send(cmd(1)); // 끊긴 동안 누른 것
		await vi.advanceTimersByTimeAsync(1000);
		await settle();
		log.links[log.links.length - 1].send({ t: 'state', state: state(2) });
		await settle();
		expect(log.opens).toHaveLength(2);
		expect(log.presentMsgs).toEqual([]); // 버려졌고 다시 오지 않는다
		log.opens[1].l.send(cmd(2));
		await settle();
		expect(log.presentMsgs).toEqual([cmd(2)]);
	});
	it('link.close() on the presenter side releases the port and re-offers without declaring a loss', async () => {
		const { log, startPresenter } = setup();
		startPresenter();
		await settle();
		log.links[0].send({ t: 'state', state: state(1) });
		await settle();
		const old = log.opens[0].l;
		const before = log.presenterMsgs.length;
		old.close();
		expect(old.open).toBe(false);
		// 옛 포트에서는 더 이상 아무것도 닿지 않는다(심장박동이 계속 와도)
		log.links[0].send({ t: 'state', state: state(2) });
		await vi.advanceTimersByTimeAsync(500);
		await settle();
		expect(log.presenterMsgs.length).toBe(before);
		// retryMs 안에 새 채널로 다시 제안하고, 새 link 가 열린다
		await vi.advanceTimersByTimeAsync(1000);
		await settle();
		expect(log.links).toHaveLength(2);
		log.links[1].send({ t: 'state', state: state(3) });
		await settle();
		expect(log.opens).toHaveLength(2);
		expect(log.opens[1].l.open).toBe(true);
		// 부탁해서 닫은 것은 잃은 것이 아니다
		await vi.advanceTimersByTimeAsync(10_000);
		expect(log.lost).toBe(0);
	});
});
