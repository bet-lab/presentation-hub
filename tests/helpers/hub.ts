import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { HUB, tempDir } from './build.ts';

// 빌드한 허브(build/index.js)를 빈 포트에 띄운다. 세대 캐시는 따로 주지 않으면 새 임시 폴더다.
// 끌 때는 이 함수가 띄운 프로세스 하나에만 신호를 보낸다.

export type Hub = {
	url: string;
	pid: number;
	/** 서버가 표준 출력과 표준 오류에 쓴 글의 끝부분 */
	output(): string;
	close(): Promise<void>;
};

export type HubOptions = {
	content: string;
	cacheDir?: string;
	/** node 에 줄 인자(build/index.js 앞) */
	nodeArgs?: string[];
	env?: Record<string, string>;
};

const OUTPUT_TAIL = 20_000;

export function freePort(): Promise<number> {
	return new Promise((resolve, reject) => {
		const server = createServer();
		server.unref();
		server.on('error', reject);
		server.listen(0, '127.0.0.1', () => {
			const address = server.address();
			const port = typeof address === 'object' && address !== null ? address.port : 0;
			server.close(() => (port > 0 ? resolve(port) : reject(new Error('빈 포트를 얻지 못했다'))));
		});
	});
}

export async function startHub(o: HubOptions): Promise<Hub> {
	// 포트를 먼저 얻어, 포트를 얻지 못해도 임시 폴더가 남지 않게 한다
	const port = await freePort();
	const cache = o.cacheDir === undefined ? await tempDir('ph-hub-cache-') : null;
	const url = `http://127.0.0.1:${port}`;
	const child = spawn(process.execPath, [...(o.nodeArgs ?? []), join(HUB, 'build', 'index.js')], {
		cwd: HUB,
		env: {
			...process.env,
			HOST: '127.0.0.1',
			PORT: String(port),
			PRESENTATION_CONTENT: o.content,
			HUB_CACHE_DIR: o.cacheDir ?? cache?.dir ?? '',
			// 열린 SSE 연결이 있어도 1초 뒤에는 끝낸다
			SHUTDOWN_TIMEOUT: '1',
			...o.env
		},
		stdio: ['ignore', 'pipe', 'pipe']
	});
	let output = '';
	const keep = (chunk: Buffer): void => {
		output = (output + chunk.toString('utf8')).slice(-OUTPUT_TAIL);
	};
	child.stdout.on('data', keep);
	child.stderr.on('data', keep);
	// 프로세스를 띄우지 못하면 'exit' 없이 'error' 만 온다. 그때도 끝난 것으로 본다
	const exited = new Promise<void>((resolve) => {
		child.once('exit', () => resolve());
		child.once('error', () => resolve());
	});
	let running = true;
	void exited.then(() => {
		running = false;
	});

	const close = async (): Promise<void> => {
		if (running) {
			child.kill('SIGTERM');
			const killed = await Promise.race([exited.then(() => true), sleep(5000).then(() => false)]);
			if (!killed) {
				child.kill('SIGKILL');
				await exited;
			}
		}
		await cache?.cleanup();
	};

	const deadline = Date.now() + 30_000;
	for (;;) {
		if (!running) {
			await cache?.cleanup();
			throw new Error(`허브가 뜨기 전에 끝났다:\n${output}`);
		}
		try {
			// 루트 주소는 덱 목록으로 보낸다. 덱 목록은 세대가 다 지어져야 답하므로, 보낸 곳까지 따라가지 않고 서버의 첫 답만 본다
			const res = await fetch(url, { redirect: 'manual' });
			await res.body?.cancel();
			break;
		} catch {
			if (Date.now() > deadline) {
				await close();
				throw new Error(`허브가 ${url} 에서 답하지 않는다:\n${output}`);
			}
			await sleep(100);
		}
	}
	return { url, pid: child.pid ?? 0, output: () => output, close };
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
