/** 한 문서의 열기·탐색·촬영. 세 문서가 각각 이 수명 안에서 모든 자리를 순서대로 방문한다. */
import type { Page, Request } from '@playwright/test';
import { droppedByBrowser, failedCaptureStop, mediaProblems, repaintInPage, within } from '../../platform/capture-browser.server.ts';
import { decodeFrame, type BakeComparisonInput, type BakeFailure } from './bake-comparison.server.ts';
import { settleInPage, STOP_LIMIT } from './stops.server.ts';

/** 허브는 실제 주소, 파일은 해시를 붙인 주소와 이 형식에 든 파일 목록을 받는다. */
export type BakeSource = { format: BakeFailure['format']; url: string; files: Set<string> | null };

/** 덱 전체 실패와 특정 자리 실패를 같은 JSON으로 바꾼다. */
export function captureFailure(
	format: BakeFailure['format'], phase: BakeFailure['phase'], error: unknown, place?: { stop: number; segmentId: string }
): BakeFailure {
	// mediaProblems는 data URL의 pathname을 돌려주기도 한다. 판정 기록에 인라인 바이트를 싣지 않는다.
	const detail = error instanceof Error ? error.message : String(error);
	const message = detail.slice(0, 1000).replace(/;base64,[^\s)]*/gi, ' (내장 매체)');
	return { format, phase, message, stop: place?.stop ?? null, segmentId: place?.segmentId ?? null, pixels: null, channel: null, evidence: null };
}

/** 문서 안에서 돈다. document.fonts.ready는 대체 글꼴로 그린 경우에도 이행하므로 개별 실패를 확인한다. */
async function failedFonts(): Promise<string[]> {
	await document.fonts.ready;
	return [...document.fonts].filter((face) => face.status === 'error').map((face) => face.family);
}

/** 모든 요청을 열기 전부터 기록한다. 오프라인 문서는 네트워크나 이 파일 묶음 밖의 경로에 기댈 수 없다. */
export function bakeScreen(page: Page, source: BakeSource, input: BakeComparisonInput, failures: BakeFailure[]) {
	const { format, url, files } = source;
	type Visit = { stop: number; segmentId: string; media: BakeFailure[]; target?: { stop: number; segmentId: string } };
	let place: Visit = { stop: 0, segmentId: input.segmentIds[0] ?? '', media: [] };
	let phase: BakeFailure['phase'] = 'open';
	// 세 문서는 실패 기록만 함께 쓴다. 늦게 도착한 응답도 요청을 시작한 자리에 귀속한다.
	const requested = new WeakMap<Request, typeof place>();
	let failed = false;
	let stopped = false;
	const fail = (at: BakeFailure['phase'], error: unknown, origin = place, media = false) => {
		if (stopped) return;
		if (origin.stop === place.stop) failed = true;
		const related = media || at === 'media' || at === 'ready';
		const source = related && origin.target ? origin.target : origin;
		const failure = captureFailure(format, at, error, at === 'open' || at === 'count' ? undefined : source);
		if (media && !origin.target) origin.media.push(failure);
		failures.push(failure);
	};
	const mediaRequest = (request: Request) => ['image', 'media'].includes(request.resourceType());
	page.on('pageerror', (error) => fail('capture', error));
	page.on('request', (request) => {
		requested.set(request, place);
		if (!files) return;
		const target = new URL(request.url());
		target.hash = '';
		if (target.protocol === 'data:' || target.protocol === 'blob:' || files.has(target.href)) return;
		fail('request', `구운 파일 밖의 요청: ${target.protocol} ${request.resourceType()}`, place, mediaRequest(request));
	});
	// 주 문서의 탐색 실패는 goto가 자리 없는 열기 오류로 기록한다.
	const opening = (request: Request) =>
		phase === 'open' && request.resourceType() === 'document' && request.url().split('#')[0] === url.split('#')[0];
	page.on('requestfailed', (request) => {
		if (opening(request) || droppedByBrowser(request)) return;
		fail('request', `끊긴 요청(${request.failure()?.errorText ?? '까닭 모름'}): ${request.resourceType()}`, requested.get(request), mediaRequest(request));
	});
	page.on('response', (response) => {
		const request = response.request();
		if (opening(request)) return;
		if (response.status() >= 400) fail('request', `받지 못한 파일(${response.status()}): ${request.resourceType()}`, requested.get(request), mediaRequest(request));
	});

	/** 캡처 창구 밖의 글꼴·매체 실패도 따로 확인한다. */
	async function assets(): Promise<void> {
		phase = 'font';
		const fonts = await page.evaluate(failedFonts);
		if (fonts.length) fail('font', '읽지 못한 글꼴: ' + fonts.join(', '));
		phase = 'media';
		for (const problem of await mediaProblems(page)) fail('media', problem);
	}

	/** 첫 준비와 각 seek의 거절을 그대로 남긴다. 문서가 캡처 주소를 떠나도 실패한다. */
	async function settle(stop: number | null): Promise<boolean> {
		phase = 'ready';
		const count = await page.evaluate(settleInPage, stop);
		if (page.url() !== url) {
			fail('open', '캡처 문서의 주소가 바뀌었다');
			stopped = true;
		} else if (typeof count !== 'number') {
			// 그림 요청의 404가 준비 실패보다 먼저 올 수 있다. 같은 이동에서 받은 매체 오류도 그 구간으로 옮긴다.
			const target = failedCaptureStop(input.segmentIds, place.stop, count.segmentId);
			if (target !== place.stop) {
				place.target = { stop: target, segmentId: input.segmentIds[target] };
				for (const failure of place.media) Object.assign(failure, place.target);
			}
			fail('ready', count.message);
			// 첫 준비가 거절되면 자리 수를 모른다. 시간 초과 뒤에는 장면의 작업이 남아 있을 수 있다.
			if (stop === null || /^(ready-timeout|no-deck|deck-rejected):/.test(count.message)) stopped = true;
		} else if (count !== input.segmentIds.length) {
			fail('count', `정지 자리가 ${input.segmentIds.length}개가 아니다: ${count}개`);
			stopped = true;
		}
		if (!stopped) await assets();
		return !stopped;
	}

	/** 첫 자리부터 seek한다. 준비와 두 번의 촬영에 하나의 시간 한도를 쓴다. */
	async function shoot(stop: number) {
		if (!await settle(stop) || failed) return;
		phase = 'capture';
		try {
			const before = await page.screenshot();
			await page.evaluate(repaintInPage);
			const after = await page.screenshot();
			await assets();
			phase = 'capture';
			const shots = { before: await decodeFrame(before, input.canvas), after: await decodeFrame(after, input.canvas) };
			return failed ? undefined : shots;
		} catch (error) {
			// 끝난 촬영·해독의 실패는 이 자리만 건너뛴다.
			if (phase !== 'capture' || page.isClosed() || (error instanceof Error && error.name === 'TimeoutError')) throw error;
			fail(phase, error);
			return;
		}
	}

	/** 현재 단계와 자리로 기록하고 시간 초과 뒤에는 호출자가 문맥을 닫는다. */
	async function limited<T>(run: () => Promise<T>, limit: number): Promise<T | undefined> {
		if (stopped) return;
		try {
			return await within(run(), limit, '60초 안에 자리의 준비와 촬영을 마치지 못했다');
		} catch (error) {
			// within은 진행 중인 호출을 취소하지 않는다. 이 문서에서는 더 이상 이동하지 않는다.
			fail(phase, error);
			stopped = true;
			return;
		}
	}

	let firstDeadline = 0;
	return {
		format,
		get stopped() { return stopped; },
		/** 처음 열린 자리도 준비 실패를 놓치지 않고 확인한 뒤 세 문서의 수가 맞을 때까지 기다린다. */
		open: () => limited(async () => {
			const response = await page.goto(url, { waitUntil: 'domcontentloaded' });
			if (response && response.status() >= 400) throw new Error(`캡처 문서를 열지 못했다(${response.status()})`);
			firstDeadline = performance.now() + STOP_LIMIT;
			return settle(null);
		}, STOP_LIMIT),
		/** 다음 자리에 갈 때 이전 자리의 PNG나 해독한 화면을 보관하지 않는다. */
		capture(stop: number, segmentId: string) {
			if (stopped) return;
			if (stop !== place.stop) failed = false;
			place = { stop, segmentId, media: [] };
			const limit = stop ? STOP_LIMIT : Math.max(0, firstDeadline - performance.now());
			return limited(() => shoot(stop), limit);
		}
	};
}
