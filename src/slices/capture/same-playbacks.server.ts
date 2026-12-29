import { availableParallelism } from 'node:os';
import { answersWithin } from '../../platform/answers-within.server.ts';
import { createCaptureBrowser, type WithPage } from '../../platform/capture-browser.server.ts';
import { samePlayback, type SamePlaybackInput } from './same-playback.server.ts';

/** Chrome 하나는 화면을 한 줄로 찍는다. 여러 개를 띄우면 함께 찍는다. 문서 둘을 나란히 넘기므로 브라우저 하나에 짝 둘까지 맡긴다 */
const BROWSERS = Math.min(4, Math.max(1, Math.floor(availableParallelism() / 4)));
const EACH = 2;

/**
 * 짝마다 두 문서의 화면이 모두 같은지. 다르면 false 이고, 그려 보지 못했으면 null 이다. over 가 울리면 그때까지의 답만 주고 도는 것을 끊는다.
 * 답을 주기 전에 띄운 브라우저를 모두 닫는다
 */
export async function samePlaybacks(inputs: readonly SamePlaybackInput[], over: AbortSignal): Promise<(boolean | null)[]> {
	const browsers = Array.from({ length: Math.min(BROWSERS, inputs.length) }, () => createCaptureBrowser('chromium'));
	const free: WithPage[] = Array.from({ length: EACH }, () => browsers.map(({ withPage }) => withPage)).flat();
	try {
		return await answersWithin(inputs, free.length, async (input) => {
			const withPage = free.shift();
			if (!withPage) throw new Error('비어 있는 브라우저가 없다');
			try {
				return await samePlayback(input, withPage);
			} catch (cause) {
				// 시한이 지나 브라우저를 닫은 것은 실패가 아니다
				if (!over.aborted) console.error('앞뒤 모습을 그려서 견주지 못했습니다:', cause instanceof Error ? cause.message : cause);
				return null;
			} finally {
				free.push(withPage);
			}
		}, over);
	} finally {
		await Promise.all(browsers.map((browser) => browser.close()));
	}
}
