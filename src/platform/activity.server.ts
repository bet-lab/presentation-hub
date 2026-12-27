import { unfinishedWrites } from './write-queue.server.ts';

/**
 * 허브를 지금 누가 쓰는지 센다. 자동 갱신(ops/macos/auto-update.mjs)이 서비스를 다시 띄워도 되는 때를 이 값으로 고른다.
 * 발표 화면은 한 번 열리면 더 묻지 않으므로, 요청이 끊긴 것만으로는 발표가 끝났는지 모른다. 그래서 연 때를 따로 남긴다.
 */

/** 발표 화면과 발표자 보기의 주소. 라이브와 작업 공간이 같은 꼴로 끝난다. 최종본은 파일 하나가 발표 화면이다 */
const TALK = /\/(?:present|presenter)$|^\/finals\/[^/]+$/;
/** 이 값을 읽는 요청. 세면 자동 갱신이 물을 때마다 쓰는 것으로 보인다 */
const SELF = '/activity.json';
/** 설치 스크립트가 허브를 확인하는 요청의 표시. 자동 갱신이 다시 띄우기 직전에 부른다 */
const CHECK = 'x-hub-check';

export type ActivityReport = {
	/** 답하는 중인 요청의 수 */
	answering: number;
	/** 끝나지 않은 쓰기의 수. 요청 없이 도는 자동 저장과 동기화도 든다 */
	writing: number;
	/** 열린 알림 연결의 수. 목록이나 발표자 보기를 띄운 화면, 남긴 요청의 답을 기다리는 발표 화면이다 */
	watching: number;
	/** 마지막 요청이 오거나 끝난 뒤로 지난 초. 서버가 뜬 때부터 센다 */
	idleSeconds: number;
	/** 발표 화면을 마지막으로 연 뒤로 지난 초. 서버가 뜬 뒤로 연 적이 없으면 null 이다 */
	talkSeconds: number | null;
};

export type Activity = {
	/** 이 값을 읽거나 설치가 확인하는 요청은 빼고, 요청 하나를 답할 때까지 세고, 알림 연결은 어느 쪽이든 닫을 때까지 센다 */
	during(request: Request, answer: () => Promise<Response>): Promise<Response>;
	report(): ActivityReport;
};

export function createActivity(now: () => number = Date.now): Activity {
	const open = { answering: 0, watching: 0 };
	let last = now();
	let talk: number | null = null;

	const begin = (kind: keyof typeof open): (() => void) => {
		open[kind] += 1;
		last = now();
		return () => {
			open[kind] -= 1;
			last = now();
		};
	};
	const seconds = (since: number): number => Math.max(0, Math.floor((now() - since) / 1000));

	/** 서버가 닫은 연결은 요청의 signal 이 알리지 않는다. 본문을 거쳐 보내 양쪽이 닫는 것을 모두 안다 */
	const watched = (response: Response, body: ReadableStream<Uint8Array>): Response => {
		const end = begin('watching');
		const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
		body.pipeTo(writable).then(end, end);
		return new Response(readable, response);
	};

	return {
		during: async (request, answer) => {
			const { pathname } = new URL(request.url);
			if (pathname === SELF || request.headers.has(CHECK)) return answer();
			const end = begin('answering');
			try {
				const response = await answer();
				// 다시 연 최종본은 304 로 답한다
				if (response.status < 400 && TALK.test(pathname)) talk = now();
				const stream = response.headers.get('content-type')?.startsWith('text/event-stream') ?? false;
				return stream && response.body !== null ? watched(response, response.body) : response;
			} finally {
				end();
			}
		},
		report: () => ({ ...open, writing: unfinishedWrites(), idleSeconds: seconds(last), talkSeconds: talk === null ? null : seconds(talk) })
	};
}
