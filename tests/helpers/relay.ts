import { once } from 'node:events';
import { createServer, request, type ServerResponse } from 'node:http';
import { freePort } from './hub.ts';

/**
 * 허브 앞에 두는 중계. 브라우저는 한 주소에 연결을 여섯까지만 연다. 고른 주소에는 답하지 않아 오래 걸리는 촬영처럼
 * 그 연결을 차지하게 한다. page.route로 붙잡은 요청은 연결을 쓰지 않아 이 상황을 만들지 못한다.
 */
export async function holdingRelay(hub: string, holds: (path: string) => boolean) {
	const held = new Set<ServerResponse>();
	const front = createServer((asked, response) => {
		const path = asked.url ?? '/';
		if (holds(path)) {
			held.add(response);
			response.on('close', () => held.delete(response));
			return;
		}
		const passed = request(hub + path, { method: asked.method, headers: asked.headers }, (answer) => {
			response.writeHead(answer.statusCode ?? 502, answer.headers);
			answer.pipe(response);
		});
		passed.on('error', () => response.destroy());
		response.on('close', () => passed.destroy());
		asked.pipe(passed);
	});
	const port = await freePort();
	front.listen(port, '127.0.0.1');
	await once(front, 'listening');
	return {
		url: `http://127.0.0.1:${port}`,
		held,
		close() {
			front.closeAllConnections();
			front.close();
		}
	};
}
