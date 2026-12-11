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
export async function startHub(o: { content?: string } = {}): Promise<Hub> {
	if (o.content !== undefined) process.env.PRESENTATION_CONTENT = o.content;

	const server = await createServer({
		configFile: `${HUB_ROOT}vite.config.ts`,
		server: { port: 0 }
	});

	let restartCount = 0;
	const restart = server.restart.bind(server);
	server.restart = async (...args) => {
		restartCount++;
		return restart(...args);
	};

	await server.listen();
	const url = server.resolvedUrls?.local[0];
	if (!url) throw new Error('허브 서버 주소를 얻지 못했다');

	return {
		url,
		server,
		restarts: () => restartCount,
		close: () => server.close()
	};
}
