import { connect, createServer, type Server } from 'node:net';

// 실제 Safari 시험 사이의 잠금. 고정된 루프백 포트를 혼자 듣는다. 잠금은 운영체제가 쥐고, 잡은 프로세스가 어떻게
// 끝나든(SIGKILL 이어도) 운영체제가 놓는다. 그래서 남은 잠금 파일도, 오래된 잠금을 넘겨받는 길도 없다. 포트가 쓰이고
// 있으면 넘겨받지 않고 실패한다.
//
// macOS 에서는 다른 프로그램이 모든 주소(0.0.0.0)에서 그 포트를 듣고 있어도 127.0.0.1 로 들을 수 있고, 그러면 그
// 프로그램의 루프백 연결을 가로챈다. 그래서 듣기 전에 127.0.0.1 로 이어 본다. 무엇이든 받으면 쓰이고 있는 것이다.
//
// 남는 좁은 한계: 다른 프로그램이 이어 보기와 듣기 사이 몇 밀리초 안에 0.0.0.0:47331 을 잡으면, 잠금을 쥔 동안 그
// 프로그램의 루프백 연결이 이 잠금에 닿아 끊긴다. 두 Safari 시험이 함께 잠금을 쥐거나 Safari 에 신호가 가지는 않는다.

/** 이어 보기에 답을 기다리는 시간. 루프백은 받거나 거절하거나 바로 답한다 */
const PROBE_LIMIT_MS = 1_000;

/** Safari 시험이 잠금으로 듣는 포트(127.0.0.1) */
export const SAFARI_LOCK_PORT = 47_331;

export type Lock = { acquire(): Promise<void>; release(): void };

const codeOf = (error: unknown): unknown => (error instanceof Error && 'code' in error ? error.code : undefined);

const busy = (port: number, cause?: unknown): Error =>
	new Error(
		`잠금 포트 127.0.0.1:${port} 를 다른 Safari 시험(또는 다른 프로그램)이 쓰고 있다. 넘겨받지 않는다. lsof -nP -iTCP:${port} -sTCP:LISTEN 으로 무엇이 듣는지 확인하고, 기다렸다가 다시 돌린다. 다른 실행의 Safari 나 safaridriver 는 끄지 않는다`,
		{ cause }
	);

/** 127.0.0.1:port 로 이어 본다. 거절(ECONNREFUSED)만 비어 있는 것으로 본다. 받거나, 답이 없거나, 다른 오류면 쓰이는 것으로 본다 */
function inUse(port: number): Promise<boolean> {
	return new Promise((done) => {
		const socket = connect({ port, host: '127.0.0.1' });
		const finish = (used: boolean): void => {
			clearTimeout(timer);
			socket.destroy();
			done(used);
		};
		const timer = setTimeout(() => finish(true), PROBE_LIMIT_MS);
		socket.once('connect', () => finish(true));
		// 끊은 뒤에 오는 오류도 받아 둔다(처리되지 않은 오류로 프로세스를 넘어뜨리지 않는다)
		socket.on('error', (error) => finish(codeOf(error) !== 'ECONNREFUSED'));
	});
}

/** probe 는 시험이 바꾼다. 이어 보기와 듣기 사이에 다른 프로그램이 포트를 잡는 경우를 만들 때 쓴다 */
export function portLock(port: number, probe: (port: number) => Promise<boolean> = inUse): Lock {
	let server: Server | null = null;
	return {
		async acquire() {
			if (server !== null) throw new Error('이 잠금은 이미 잡았다');
			if (await probe(port)) throw busy(port);
			const s = createServer((socket) => socket.destroy());
			try {
				await new Promise<void>((done, fail) => {
					s.once('error', fail);
					s.listen({ port, host: '127.0.0.1', exclusive: true }, () => done());
				});
			} catch (error) {
				if (codeOf(error) === 'EADDRINUSE') throw busy(port, error);
				throw error;
			}
			// 잠금이 이 프로세스를 붙들지 않는다
			s.unref();
			server = s;
		},
		release() {
			server?.close();
			server = null;
		}
	};
}
