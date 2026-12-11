import { fileURLToPath } from 'node:url';
import { createServer, type ViteDevServer } from 'vite';

const HUB_ROOT = fileURLToPath(new URL('../../', import.meta.url));

export type Hub = {
	url: string;
	server: ViteDevServer;
	restarts(): number;
	close(): Promise<void>;
};

// 허브 개발 서버를 빈 포트로 띄운다. content 를 주면 내용 리포 경로로 쓴다.
// content 가 없으면 앞선 호출의 값을 물려받지 않도록 PRESENTATION_CONTENT 를 지운다.
// 설정은 재시작 때 다시 읽으므로 서버가 닫힐 때까지 값을 두고, close 에서 원래 값으로 되돌린다.
export async function startHub(o: { content?: string } = {}): Promise<Hub> {
	const previous = process.env.PRESENTATION_CONTENT;
	const restoreEnv = () => {
		if (previous === undefined) delete process.env.PRESENTATION_CONTENT;
		else process.env.PRESENTATION_CONTENT = previous;
	};
	if (o.content !== undefined) process.env.PRESENTATION_CONTENT = o.content;
	else delete process.env.PRESENTATION_CONTENT;

	let server: ViteDevServer;
	try {
		server = await createServer({
			configFile: `${HUB_ROOT}vite.config.ts`,
			server: { port: 0 }
		});
	} catch (e) {
		restoreEnv();
		throw e;
	}

	let restartCount = 0;
	const restart = server.restart.bind(server);
	server.restart = async (...args) => {
		restartCount++;
		return restart(...args);
	};

	try {
		await server.listen();
	} catch (e) {
		await server.close();
		restoreEnv();
		throw e;
	}
	const url = server.resolvedUrls?.local[0];
	if (!url) {
		await server.close();
		restoreEnv();
		throw new Error('허브 서버 주소를 얻지 못했다');
	}

	return {
		url,
		server,
		restarts: () => restartCount,
		close: async () => {
			try {
				await server.close();
			} finally {
				restoreEnv();
			}
		}
	};
}
