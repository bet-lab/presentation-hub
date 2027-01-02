import type { Page } from 'playwright';
import { isOurs, mediaProblems, repaintInPage, watchPage, within, type WithPage } from '../../platform/capture-browser.server.ts';
import type { InspectScreen } from './ports.ts';

/** 준비와 촬영을 합친 한 자리의 상한. 무대의 장면 준비와 그림 대기에는 각각 더 짧은 한도가 있다. */
export const STOP_LIMIT = 60_000;

/**
 * 문서 안에서 돈다. at 이 있으면 그 정지 자리로 가고, 준비되기를 기다린 뒤 덱의 정지 자리 수를 돌려준다. 캡처 창구가 거절하면
 * 까닭의 이름과 글을 돌려준다(no-deck, deck-rejected, seek-out-of-range, seek-superseded, ready-timeout, ready-failed)
 */
export const settleInPage = async (at: number | null): Promise<number | { message: string; segmentId?: string }> => {
	const isDeck = (raw: unknown): raw is { stops(): number; seek(to: number): Promise<void>; ready(): Promise<void> } =>
		typeof raw === 'object' && raw !== null && 'stops' in raw && 'seek' in raw && 'ready' in raw;
	const deck: unknown = Reflect.get(window, '__deck');
	if (!isDeck(deck)) return { message: '플레이어 문서에 캡처 창구(window.__deck)가 없다' };
	try {
		if (at !== null) await deck.seek(at);
		await deck.ready();
		return deck.stops();
	} catch (reason) {
		if (!(reason instanceof Error)) return { message: String(reason) };
		const message = `${reason.name}: ${reason.message}`;
		return 'segmentId' in reason && typeof reason.segmentId === 'string' ? { message, segmentId: reason.segmentId } : { message };
	}
};

/** 옮기지 못한 구간에 무대가 놓는 상자(stage 의 unmigratedBox). 문서 안에서 돌아 제목 줄과 까닭 줄을 잇는다. 앞뒤 구간도 미리 그려 두므로 보이는 무대만 본다 */
export const unmigratedInPage = (): { segmentId: string | undefined; text: string } | null => {
	const box = document.querySelector<HTMLElement>('.ph-stage:not([inert]) [data-unmigrated-scene]');
	return box && { segmentId: box.dataset.unmigratedSegment, text: [...box.querySelectorAll('p')].map((line) => line.textContent).join('. ') };
};

type Failure = { ok: false; stop: number | null; segmentId?: string; message: string };
type Taken<T> = { ok: true; shots: T[] } | Failure;

/**
 * 처음 연 자리의 준비 실패는 그 자리로 센다. 범위 PDF와 PNG는 고른 첫 자리에서 바로 연다. 덱 자체를 열지 못한 경우만 자리가 없다.
 * 지정한 경로가 없으면 모든 자리를 차례로 찍는다. 요청과 페이지 오류는 촬영이 끝난 뒤에도 확인한다.
 */
export async function takeStops<T>(
	page: Page,
	url: string,
	path: { stops: number; indices: readonly number[] } | null,
	shoot: (at: number, step: number) => Promise<T>,
	openedAt = 0
): Promise<Taken<T>> {
	const problems: string[] = [];
	watchPage(page, problems);
	let segmentId: string | undefined;
	const failed = (stop: number | null, why: string): Failure =>
		({ ok: false, stop, ...(segmentId && { segmentId }), message: [...new Set([why, ...problems])].join('; ') });
	const timeout = `${STOP_LIMIT / 1000}초 안에 정지 자리의 준비와 촬영을 마치지 못했다`;
	let at: number | null = null;
	try {
		// load 이벤트는 그림 등도 기다린다. 플레이어 모듈이 실행되면 준비·그림 대기를 직접 시작한다.
		await page.goto(url, { waitUntil: 'domcontentloaded' });
		at = openedAt;
		// 처음 연 자리의 준비와 촬영에도 한 번의 한도만 준다.
		const firstDeadline = performance.now() + STOP_LIMIT;
		const remaining = () => Math.max(0, firstDeadline - performance.now());
		const count = await within(page.evaluate(settleInPage, null), STOP_LIMIT, timeout);
		if (typeof count !== 'number') {
			segmentId = count.segmentId;
			return failed(count.message.startsWith('ready-') ? openedAt : null, count.message);
		}
		if (path !== null && count !== path.stops) return failed(null, `덱의 정지 자리가 ${path.stops}개가 아니다: ${count}개`);
		const indices = path?.indices ?? Array.from({ length: count }, (_, i) => i);
		// 건너뛰는 문서도 처음 연 화면의 매체 오류를 그 자리에 남긴 뒤 이동한다.
		if (indices.length > 0 && indices[0] !== openedAt) {
			problems.push(...await within(mediaProblems(page), remaining(), timeout));
			if (problems.length > 0) return failed(openedAt, problems[0] ?? '');
		}
		const shots: T[] = [];
		const capture = async (index: number, step: number): Promise<T> => {
			// 장면 검사의 첫 기준은 문서를 처음 연 화면이다. 같은 자리를 다시 그리면 첫 mount의 결함을 놓친다.
			if (path === null || step !== 0 || index !== openedAt) {
				const settled = await page.evaluate(settleInPage, index);
				if (typeof settled !== 'number') {
					segmentId = settled.segmentId;
					throw new Error(settled.message);
				}
			}
			problems.push(...await mediaProblems(page));
			if (problems.length > 0) throw new Error(problems[0]);
			return shoot(index, step);
		};
		for (const index of indices) {
			at = index;
			const limit = shots.length === 0 && index === openedAt ? remaining() : STOP_LIMIT;
			shots.push(await within(capture(index, shots.length), limit, timeout));
			if (problems.length > 0) return failed(index, problems[0] ?? '');
		}
		return { ok: true, shots };
	} catch (error) {
		if (error instanceof Error && 'segmentId' in error && typeof error.segmentId === 'string') segmentId = error.segmentId;
		return failed(at, error instanceof Error ? error.message : String(error));
	}
}

/** 네트워크 변경으로 끊긴 그림을 모두 몇 번까지 그리는지 */
const DRAWS = 3;
/** 다시 그리기 전에 쉬는 시간. 네트워크 변경은 몰려서 일어날 수 있다 */
const SETTLING = 1_000;

/**
 * 새 페이지에서 draw 로 찍는다. Chrome 은 기기의 네트워크 인터페이스가 바뀌면(컨테이너를 켜고 끄는 서버에서 잦다) 루프백 요청도
 * net::ERR_NETWORK_CHANGED 로 끊는다. 문서의 잘못이 아니므로, 촬영 서버로 간 요청이 그렇게 끊겨 실패한 때만 다시 찍는다. 받지 못한
 * 파일(404 등)이 함께 있으면 다시 찍지 않는다. 끝내 끊기면 마지막 실패의 글에 까닭을 덧붙인다
 */
export async function redrawOnNetworkChange<T>(
	url: string, canvas: { w: number; h: number }, withPage: WithPage, draw: (page: Page) => Promise<Taken<T>>
): Promise<Taken<T>> {
	const home = new URL(url).origin;
	for (let n = 1; ; n++) {
		let dropped = false;
		let missing = false;
		const result = await withPage(canvas, (page) => {
			page.on('requestfailed', (request) => {
				const ours = request.url() === url || (new URL(request.url()).origin === home && isOurs(request.url()));
				if (ours && request.failure()?.errorText === 'net::ERR_NETWORK_CHANGED') dropped = true;
			});
			page.on('response', (response) => {
				if (response.status() >= 400 && new URL(response.url()).origin === home && isOurs(response.url())) missing = true;
			});
			return draw(page);
		});
		if (result.ok || !dropped || missing) return result;
		if (n === DRAWS) {
			return { ...result, message: `${result.message}; 기기의 네트워크가 바뀌어 Chrome 이 요청을 끊었다(${DRAWS}번 그렸다)` };
		}
		await new Promise((done) => setTimeout(done, SETTLING));
	}
}

export type ScreenRequest = {
	url: string;
	canvas: { w: number; h: number };
	stops: number;
	steps: { at: number; inspect: boolean; names?: boolean }[];
};

export type ScreenResult = Taken<{ png: Uint8Array; findings: string[]; misnamed: string[] }>;

/** 문서 안에서 돈다. 지금 선 장면이 물체에 붙인 이름 가운데 틀린 것을 한 줄씩 받는다(stage 의 object-names.client.ts) */
const misnamedInPage = (): string[] => {
	const read: unknown = Reflect.get(window, '__deckObjects');
	if (typeof read !== 'function') throw new Error('플레이어 문서에 물체의 이름을 읽는 창구(window.__deckObjects)가 없다');
	return read();
};

/** 같은 문서 안에서 지정한 순서로 다시 그려 찍는다. 검사할 곳과 판정은 그려 보는 검사가 정한다. */
export function captureScreens(
	o: ScreenRequest, withPage: WithPage, inspect: InspectScreen,
	watchImages?: (page: Page) => Promise<() => string[]>
): Promise<ScreenResult> {
	return redrawOnNetworkChange(o.url, o.canvas, withPage, async (page) => {
		const broken = await watchImages?.(page);
		const result = await takeStops(page, o.url, { stops: o.stops, indices: o.steps.map((step) => step.at) }, async (_, step) => {
			await page.evaluate(repaintInPage);
			const png = await page.screenshot();
			const findings = o.steps[step]?.inspect ? await page.evaluate(inspect, o.canvas) : [];
			if (typeof findings === 'string') throw new Error(findings);
			return { png, findings, misnamed: o.steps[step]?.names ? await page.evaluate(misnamedInPage) : [] };
		});
		if (!broken || result.ok || !result.message.startsWith('ready-failed:')) return result;
		return { ...result, message: [result.message, ...broken()].join('; ') };
	});
}
