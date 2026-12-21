/** 한 문서의 열기·탐색·촬영. 세 문서가 각각 이 수명 안에서 모든 자리를 순서대로 방문한다. */
import type { Page } from '@playwright/test';
import { mediaProblems, repaintInPage, within } from '../../platform/capture-browser.server.ts';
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
	let place = { stop: 0, segmentId: input.segmentIds[0] ?? '' };
	let phase: BakeFailure['phase'] = 'open';
	const fail = (at: BakeFailure['phase'], error: unknown) => failures.push(captureFailure(format, at, error, at === 'open' ? undefined : place));
	page.on('pageerror', (error) => fail('capture', error));
	page.on('request', (request) => {
		if (!files) return;
		const target = new URL(request.url());
		target.hash = '';
		if (target.protocol === 'data:' || target.protocol === 'blob:' || files.has(target.href)) return;
		fail('request', `구운 파일 밖의 요청: ${target.protocol} ${request.resourceType()}`);
	});
	page.on('requestfailed', (request) => {
		fail('request', `끊긴 요청(${request.failure()?.errorText ?? '까닭 모름'}): ${request.resourceType()}`);
	});
	page.on('response', (response) => {
		if (response.status() >= 400) fail('request', `받지 못한 파일(${response.status()}): ${response.request().resourceType()}`);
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
		if (typeof count === 'string') {
			fail('ready', count);
		} else if (count !== input.segmentIds.length) {
			failures.push(captureFailure(format, 'count', `정지 자리가 ${input.segmentIds.length}개가 아니다: ${count}개`));
			return false;
		}
		if (page.url() !== url) fail('open', '캡처 문서의 주소가 바뀌었다');
		await assets();
		return typeof count === 'number';
	}

	/** 첫 자리부터 seek한다. 준비와 두 번의 촬영에 하나의 시간 한도를 쓴다. */
	async function shoot(stop: number) {
		const previous = failures.length;
		if (!await settle(stop) || previous !== failures.length) return;
		phase = 'capture';
		const before = await page.screenshot();
		await page.evaluate(repaintInPage);
		const after = await page.screenshot();
		await assets();
		phase = 'capture';
		return { before: await decodeFrame(before, input.canvas), after: await decodeFrame(after, input.canvas) };
	}

	/** 현재 단계와 자리로 기록하고 시간 초과 뒤에는 호출자가 문맥을 닫는다. */
	async function limited<T>(run: () => Promise<T>, limit: number): Promise<T | undefined> {
		try {
			return await within(run(), limit, '60초 안에 자리의 준비와 촬영을 마치지 못했다');
		} catch (error) {
			fail(phase, error);
			return;
		}
	}

	let firstDeadline = 0;
	return {
		format,
		/** 처음 열린 자리도 준비 실패를 놓치지 않고 확인한 뒤 세 문서의 수가 맞을 때까지 기다린다. */
		open: () => limited(async () => {
			await page.goto(url, { waitUntil: 'domcontentloaded' });
			firstDeadline = performance.now() + STOP_LIMIT;
			return settle(null);
		}, STOP_LIMIT),
		/** 다음 자리에 갈 때 이전 자리의 PNG나 해독한 화면을 보관하지 않는다. */
		capture(stop: number, segmentId: string) {
			place = { stop, segmentId };
			return limited(() => shoot(stop), stop ? STOP_LIMIT : Math.max(0, firstDeadline - performance.now()));
		}
	};
}
