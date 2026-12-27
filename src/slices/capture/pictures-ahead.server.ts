/**
 * 목록에 놓일 그림을 사람이 보기 전에 찍어 두는 차례. 무엇을 찍을지는 받고, 언제 찍고 언제 멈출지만 정한다.
 * 그림은 한 장씩 찍는다. 사람이 청한 그림이 먼저인 것은 찍는 쪽(createThumbnails 의 ahead)이 지킨다.
 */
import { setTimeout as delay } from 'node:timers/promises';
import type { ReadThumbnail } from './ports.ts';

/** 미리 찍을 그림. name 은 그림이 달라지면 함께 달라지는 이름이라, 한 번 본 이름은 다시 열지 않는다. 그런 이름이 없으면 null 이다 */
export type PictureAhead = { name: string | null; read: ReadThumbnail };

type Options = {
	/** 지금 목록에 놓일 그림을 먼저 보일 것부터 준다. 차례마다 처음부터 다시 부른다 */
	list(): AsyncIterable<PictureAhead>;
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
		for await (const { name, read } of o.list()) {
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
		if (!stop.signal.aborted) running ??= run();
	}
	return {
		changed,
		/** 새로 찍지 않는다. 읽고 있던 목록은 기다리지 않는다. 찍던 그림은 찍는 쪽을 닫을 때 끝난다 */
		close: (): void => stop.abort()
	};
}
