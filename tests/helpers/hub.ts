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
	/** 같은 주소에서 서버 재시작을 검사할 때 쓴다. */
	port?: number;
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

/**
 * 시험이 띄우는 허브의 환경. 셸의 환경을 물려주되, 시험의 결과를 바꾸는 허브 설정은 빈 값으로 덮어 기본값을 쓰게 한다.
 * o.env 가 준 값은 그 뒤에 와서 이긴다
 */
export function hubEnv(o: Pick<HubOptions, 'content' | 'env'>, at: { port: number; cacheDir: string; dataDir: string }): NodeJS.ProcessEnv {
	return {
		...process.env,
		HOST: '127.0.0.1',
		PORT: String(at.port),
		PRESENTATION_CONTENT: o.content,
		HUB_CACHE_DIR: at.cacheDir,
		HUB_DATA_DIR: at.dataDir,
		NODE_ENV: 'test',
		HUB_TEST_SKIP_BAKE: '1',
		// 시험은 허브를 자주 켰다 끈다. 저장하지 않는 허브까지 켤 때마다 후보를 짓지 않게 한다
		HUB_WARM_UP: '0',
		HUB_PICTURES_AHEAD: '0',
		HUB_CAPTURE_ENGINE: 'chromium',
		// 빈 값이라 동시에 감시하는 작업 공간의 한도는 기본값이다
		HUB_WATCH_LIMIT: '',
		// 시험에서 직접 지정한 경우에만 동기화한다. 기기의 원격과 매체 폴더를 물려받지 않는다.
		HUB_SYNC_REMOTE: '', HUB_MEDIA_STORE: '', HUB_SYNC_INTERVAL_MS: '', HUB_SYNC_QUIET_MS: '',
		HUB_CLEANUP_INTERVAL_MS: '', HUB_TEST_CLEANUP_RETENTION_MS: '',
		// 열린 SSE 연결이 있어도 1초 뒤에는 끝낸다
		SHUTDOWN_TIMEOUT: '1',
		...o.env
	};
}

export async function startHub(o: HubOptions): Promise<Hub> {
	// 포트를 먼저 얻어, 포트를 얻지 못해도 임시 폴더가 남지 않게 한다
	const port = o.port ?? await freePort();
	const cache = o.cacheDir === undefined ? await tempDir('ph-hub-cache-') : null;
	const data = await tempDir('ph-hub-data-').catch(async (error: unknown) => {
		await cache?.cleanup();
		throw error;
	});
	const cleanup = () => Promise.all([cache?.cleanup(), data.cleanup()]);
	const url = `http://127.0.0.1:${port}`;
	const project = process.env.TEST_WORKER_INDEX === undefined ? undefined : (await import('@playwright/test')).test.info().project.name;
	const child = spawn(process.execPath, [...(o.nodeArgs ?? []), join(HUB, 'build', 'index.js')], {
		cwd: HUB,
		env: hubEnv({ content: o.content, env: { HUB_CAPTURE_ENGINE: project === 'webkit' ? 'webkit' : 'chromium', ...o.env } }, { port, cacheDir: o.cacheDir ?? cache?.dir ?? '', dataDir: data.dir }),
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
		await cleanup();
	};

	const deadline = Date.now() + 30_000;
	for (;;) {
		if (!running) {
			await cleanup();
			throw new Error(`허브가 뜨기 전에 끝났다:\n${output}`);
		}
		try {
			// 뜬 것은 첫 답으로 안다. 뿌리(/)는 덱 목록으로 보내므로 그 보냄을 따라가지 않는다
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
