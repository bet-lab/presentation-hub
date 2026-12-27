/**
 * 목록에 놓일 그림을 사람이 보기 전에 찍어 두는 차례. 목록에 무엇이 있는지는 받고, 어떤 차례로 언제 찍고 언제 멈출지를 정한다.
 * 그림은 한 장씩 찍는다. 사람이 청한 그림이 먼저인 것은 찍는 쪽(createThumbnails 의 ahead)이 지킨다.
 */
import { setTimeout as delay } from 'node:timers/promises';
import type { ReadThumbnail } from './ports.ts';

/** 지금 목록에 놓인 것과 그 그림을 여는 법. name 은 그림이 달라지면 함께 달라지는 이름이라, 한 번 본 이름은 다시 열지 않는다 */
export type ListedPictures = {
	lists(): Promise<{ scenes: { id: string; name: string }[]; decks: { id: string }[] }>;
	slides(deck: string): Promise<{ name: string; query: Record<string, string> }[]>;
	scene(id: string): ReadThumbnail;
	/** 덱 카드의 그림. 견줄 이름이 없어 차례마다 묻는다 */
	cover(deck: string): ReadThumbnail;
	slide(deck: string, query: Record<string, string>): ReadThumbnail;
};

type Options = {
	/** 거짓이면 알림을 받아도 아무것도 하지 않는다 */
	enabled: boolean;
	listed: ListedPictures;
	/** 없으면 찍는다. 그림의 바이트 수를 주고, 그사이 입력이 바뀌어 다음 차례에 다시 물어야 하면 null 이다 */
	ahead(read: ReadThumbnail, stop: AbortSignal): Promise<number | null>;
	/** 지금 기기에 부담을 주어도 되는지. 배터리로 돌 때는 거짓이다 */
	allowed(): Promise<boolean>;
	/** 알림 뒤 시작하기까지. 저장이 이어질 때 여러 번 훑지 않는다 */
	settleMs?: number;
	/** 부담을 줄 수 없을 때 다시 묻기까지, 그리고 찍는 동안 다시 확인하는 사이 */
	recheckMs?: number;
	/** 한 차례에 갖춰 둘 그림의 합. 캐시의 절반이다. 넘기면 사람이 본 그림을 밀어내고, 다음 차례에 제 그림까지 밀어낸다 */
	budget?: number;
};

/** 장면 목록, 덱 카드, 덱마다의 슬라이드 목록 차례다. 덱은 제 차례에 읽어, 앞의 것을 찍는 사이 고친 덱도 지금 모습으로 찍는다 */
async function* inOrder(listed: ListedPictures): AsyncGenerator<{ name: string | null; read: ReadThumbnail }> {
	const { scenes, decks } = await listed.lists();
	for (const { id, name } of scenes) yield { name, read: listed.scene(id) };
	for (const { id } of decks) yield { name: null, read: listed.cover(id) };
	for (const { id } of decks) {
		for (const { name, query } of await listed.slides(id)) yield { name, read: listed.slide(id, query) };
	}
}

export function createPicturesAhead(o: Options) {
	const { settleMs = 5_000, recheckMs = 60_000, budget = 256 * 1024 * 1024 } = o;
	const stop = new AbortController();
	let sizes = new Map<string, number>();
	let again = false;
	let running: Promise<void> | undefined;

	/** 부담을 주어도 될 때까지 기다린다. 확인한 때를 준다 */
	const wait = async (): Promise<number> => {
		while (!await o.allowed()) await delay(recheckMs, undefined, { signal: stop.signal, ref: false });
		return performance.now();
	};
	const pass = async (): Promise<void> => {
		let checked = await wait();
		const seen = new Map<string, number>();
		let total = 0;
		for await (const { name, read } of inOrder(o.listed)) {
			stop.signal.throwIfAborted();
			let size = name === null ? undefined : sizes.get(name);
			if (size === undefined) {
				if (performance.now() - checked > recheckMs) checked = await wait();
				size = await o.ahead(read, stop.signal) ?? undefined;
				if (size === undefined) continue;
			}
			if (name !== null) seen.set(name, size);
			total += size;
			if (total > budget) break;
		}
		sizes = seen;
	};
	const run = async (): Promise<void> => {
		try {
			await delay(settleMs, undefined, { signal: stop.signal, ref: false });
			again = false;
			await pass();
		} catch (error) {
			// 반영하는 동안에는 덱을 읽지 못한다. 그 끝의 알림에서 다시 훑는다.
			if (!stop.signal.aborted) console.warn('목록의 그림을 미리 찍지 못했다', error);
		} finally {
			running = undefined;
		}
		if (again && !stop.signal.aborted) changed();
	};
	/** 세대나 덱이 바뀌었다. 훑는 중이면 끝난 뒤 한 번 더 훑는다 */
	function changed(): void {
		again = true;
		if (o.enabled && !stop.signal.aborted) running ??= run();
	}
	return {
		changed,
		/** 허브의 알림 가운데 목록의 그림이 달라질 수 있는 것만 듣는다 */
		heard: (event: string): void => { if (event === 'build' || event === 'decks') changed(); },
		/** 새로 찍지 않는다. 읽고 있던 목록은 기다리지 않는다. 찍던 그림은 찍는 쪽을 닫을 때 끝난다 */
		close: (): void => stop.abort()
	};
}
