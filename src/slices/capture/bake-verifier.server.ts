/** 서버가 엔진별로 하나씩 소유하는 검증기. 덱마다 문서별 문맥을 열고 작업이 끝나면 브라우저만 남긴다. */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Browser, BrowserContext } from '@playwright/test';
import { CAPTURE_CHROME, within } from '../../platform/capture-browser.server.ts';
import { isInvalidBakeArchive, unpackBake } from './bake-archive.server.ts';
import { compareFrames, type BakeComparison, type BakeComparisonInput, type BakeVersion } from './bake-comparison.server.ts';
import { bakeScreen, captureFailure, type BakeSource } from './bake-screen.server.ts';

/** 판정·해독·촬영 조건이 바뀌면 올린다. 엔진과 실제 브라우저 판은 별도로 대조한다. */
// v2의 archive 기록만으로는 형식 오류와 일시적인 해제 실패를 구별할 수 없다.
// v3의 화면 차이에는 Chrome이 그릴 때마다 다르게 그린 것이 섞여 있어 다시 대조한다.
// v4는 미리 띄운 구간의 실패도 촬영 중이던 자리에 기록한다.
const COMPARATOR = 'bake-rgba-v5';

/** 서버는 재시작 때 version을 대조하고 종료 때 close를 기다린다. 취소된 비교의 결과는 게시하지 않는다. */
export type BakeVerifier = {
	version(): Promise<BakeVersion>;
	compare(input: BakeComparisonInput, signal?: AbortSignal): Promise<BakeComparison>;
	close(): Promise<void>;
};

/** 문서마다 같은 화면 조건을 주고 구운 파일만 각각 오프라인 문맥에서 연다. */
async function inspect(
	browser: Browser, input: BakeComparisonInput, report: BakeComparison, sources: BakeSource[], signal: AbortSignal
): Promise<void> {
	const contexts: BrowserContext[] = [];
	/** 중단이 문맥 생성과 겹쳐도 finally에서 새로 열린 것까지 닫는다. */
	const close = async () => {
		await within(Promise.all(contexts.map((context) => context.close())), 15_000, '검증 문맥을 닫지 못했다');
	};
	/** 작업 취소 때는 열린 탭부터 닫아, 답이 없는 페이지의 evaluate도 끝낸다. */
	const cancel = () => { void close().catch(() => {}); };
	/** 새 문맥과 탭의 생성에는 Playwright의 탐색 시간 상한이 걸리지 않는다. */
	const prepare = async () => {
		const screens = [];
		for (const source of sources) {
			signal.throwIfAborted();
			const context = await browser.newContext({
				viewport: { width: input.canvas.w, height: input.canvas.h }, deviceScaleFactor: 1,
				colorScheme: 'light', locale: 'ko-KR', offline: source.format !== 'hub', serviceWorkers: 'block'
			});
			contexts.push(context);
			signal.throwIfAborted();
			const page = await context.newPage();
			await page.emulateMedia({ media: 'screen' });
			screens.push(bakeScreen(page, source, input, report.failures));
		}
		return screens;
	};
	signal.addEventListener('abort', cancel, { once: true });
	try {
		const screens = await within(prepare(), 30_000, '검증 문서를 띄울 수 없다').catch(async (error: unknown) => {
			// 문맥을 아직 넘겨받지 못한 경우도 브라우저를 통째로 닫아 회수한다.
			await within(browser.close(), 15_000, '검증 브라우저를 닫지 못했다');
			throw error;
		});
		const opened = await Promise.all(screens.map((screen) => screen.open()));
		if (!opened.every(Boolean)) return;
		for (const [stop, segmentId] of input.segmentIds.entries()) {
			signal.throwIfAborted();
			const frames = await Promise.all(screens.map(async (screen) => ({
				format: screen.format, shots: await screen.capture(stop, segmentId)
			})));
			signal.throwIfAborted();
			const reference = frames.find((f) => f.format === 'hub')?.shots?.after;
			for (const { format, shots } of frames) {
				if (!shots) continue;
				const where = { format, stop, segmentId };
				await compareFrames(input, report, { ...where, phase: 'repaint' }, shots.before, shots.after);
				if (reference && format !== 'hub') await compareFrames(input, report, { ...where, phase: 'compare' }, reference, shots.after);
			}
			// 중단된 문서의 호출이 아직 진행 중일 수 있다. 이 자리의 독립적인 검사까지만 마친다.
			if (screens.some((screen) => screen.stopped)) return;
		}
	} finally {
		signal.removeEventListener('abort', cancel);
		await close();
	}
}

/** ZIP을 새 전용 폴더에 풀고 항상 회수한다. 압축 해제 실패도 해당 형식의 기록에 넣는다. */
async function verify(
	browser: Browser, version: BakeVersion, input: BakeComparisonInput, signal: AbortSignal
): Promise<BakeComparison> {
	const report: BakeComparison = { version, ok: false, checks: [], failures: [] };
	if (!input.segmentIds.length) {
		report.failures.push(captureFailure('hub', 'count', '덱에 정지 자리가 없다'));
		return report;
	}
	const dir = await mkdtemp(join(tmpdir(), 'ph-bake-verify-'));
	try {
		let files: string[];
		const unpackSignal = AbortSignal.any([signal, AbortSignal.timeout(60_000)]);
		try {
			files = await unpackBake(input.zipPath, dir, unpackSignal);
			unpackSignal.throwIfAborted();
		} catch (error) {
			signal.throwIfAborted();
			const phase = !unpackSignal.aborted && isInvalidBakeArchive(error) ? 'archive' : 'archive-io';
			report.failures.push(captureFailure('folder', phase, unpackSignal.aborted ? unpackSignal.reason : error));
			return report;
		}
		const sources: BakeSource[] = [{ format: 'hub', url: input.url, files: null }];
		if (input.htmlPath !== null) {
			const html = pathToFileURL(input.htmlPath).href;
			sources.push({ format: 'inline', url: html + '#capture', files: new Set([html]) });
		}
		const folder = pathToFileURL(join(dir, 'index.html')).href;
		sources.push({ format: 'folder', url: folder + '#capture', files: new Set(files.map((name) => pathToFileURL(join(dir, name)).href)) });
		await inspect(browser, input, report, sources, signal);
		report.ok = !report.failures.length && report.checks.length === input.segmentIds.length * (2 * sources.length - 1);
		return report;
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

/** 한 엔진에 브라우저 한 개, 한 번에 덱 하나만 연다. 종료·중단은 진행 중인 촬영과 대기 작업을 거절한다. */
export function createBakeVerifier(engine: BakeVersion['engine']): BakeVerifier {
	const lifetime = new AbortController();
	let opening: Promise<Browser> | undefined;
	let tail = Promise.resolve();
	let closing: Promise<void> | undefined;
	/** 서버 기동에서는 Playwright를 읽지 않는다. 죽은 브라우저는 다음 검사에서 다시 띄운다. */
	const launch = async () => {
		const { chromium, webkit } = await import('@playwright/test');
		const browser = await (engine === 'webkit' ? webkit.launch() : chromium.launch(CAPTURE_CHROME));
		browser.once('disconnected', () => { opening = undefined; });
		return browser;
	};
	/** 동시에 들어온 판 조회와 검사는 같은 기동을 기다린다. */
	const get = async () => {
		lifetime.signal.throwIfAborted();
		const current = opening ??= launch();
		try {
			const browser = await current;
			if (!browser.isConnected()) throw new Error('검증 브라우저와 연결이 끊겼다');
			return browser;
		} catch (error) {
			if (opening === current) opening = undefined;
			throw error;
		}
	};
	/** 실제로 검사에 쓴 인스턴스의 판을 적는다. */
	const describe = (browser: Browser): BakeVersion => ({ engine, browser: browser.version(), comparator: COMPARATOR });
	return {
		/** 파일을 다시 굽지 않고도 저장했던 판정의 재사용 조건을 읽는다. */
		version: async () => describe(await get()),
		/** 앞 작업의 실패는 다음 덱으로 전달하지 않는다. 종료·사용자 취소는 판정 대신 취소 사유로 거절한다. */
		compare(input, abort) {
			const signal = abort ? AbortSignal.any([lifetime.signal, abort]) : lifetime.signal;
			if (signal.aborted) return Promise.reject(signal.reason);
			const work = tail.then(async () => {
				signal.throwIfAborted();
				const browser = await get();
				signal.throwIfAborted();
				try {
					return await verify(browser, describe(browser), input, signal);
				} finally {
					signal.throwIfAborted();
				}
			});
			tail = work.then(() => {}, () => {});
			return work;
		},
		/** 아직 기동 중인 경우와 중복 종료를 포함해 실행 중인 작업의 회수까지 기다린다. */
		close() {
			return closing ??= (async () => {
				lifetime.abort();
				const browser = await opening?.catch(() => undefined);
				await Promise.all([tail, browser && within(browser.close(), 15_000, '검증 브라우저를 닫지 못했다')]);
			})();
		}
	};
}
