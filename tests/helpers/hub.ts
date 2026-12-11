import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createServer, type ViteDevServer } from 'vite';

const HUB_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const START_LOCK = join(HUB_ROOT, 'node_modules', '.hub-start.lock');
// 허브 하나가 뜨는 데는 몇 초면 된다. 이보다 오래된 잠금은 죽은 프로세스가 남긴 것으로 본다.
const STALE_LOCK_MS = 30_000;
const LOCK_WAIT_MS = 120_000;

// SvelteKit 은 개발 서버가 뜰 때 .svelte-kit/types/route_meta_data.json 을 읽고 잠금 없이 다시 쓴다.
// 같은 시각에 뜬 다른 허브가 쓰다 만 그 파일을 읽으면 라우트 목록을 만들지 못해 그 허브의 페이지가 뜨지 않는다.
// Playwright 작업자는 서로 다른 프로세스이므로, 허브를 띄우는 동안만 프로세스 사이 잠금(폴더 하나)을 잡는다.
async function whileStarting<T>(start: () => Promise<T>): Promise<T> {
	const deadline = Date.now() + LOCK_WAIT_MS;
	for (;;) {
		try {
			await mkdir(START_LOCK);
			break;
		} catch (e) {
			if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
			const since = await stat(START_LOCK).then(
				(s) => Date.now() - s.mtimeMs,
				() => 0
			);
			if (since > STALE_LOCK_MS) await rm(START_LOCK, { recursive: true, force: true });
			else if (Date.now() > deadline) throw new Error(`허브를 띄우는 잠금을 얻지 못했다: ${START_LOCK}`, { cause: e });
			else await sleep(50);
		}
	}
	try {
		return await start();
	} finally {
		await rm(START_LOCK, { recursive: true, force: true });
	}
}

export type Hub = {
	url: string;
	server: ViteDevServer;
	restarts(): number;
	close(): Promise<void>;
};

// 허브 개발 서버를 빈 포트로 띄운다. content 를 주면 내용 리포 경로로 쓴다.
// content 가 없으면 앞선 호출의 값을 물려받지 않도록 PRESENTATION_CONTENT 를 지운다.
// 설정은 재시작 때 다시 읽으므로 서버가 닫힐 때까지 값을 두고, close 에서 원래 값으로 되돌린다.
//
// 의존성 캐시는 허브마다 따로 둔다. 같은 시각에 뜬 허브들이 캐시를 함께 쓰면, 한 허브가 의존성을 다시 묶으며
// 캐시를 지우는 사이에 다른 허브의 페이지가 모듈을 받지 못한다. 허용 경로 밖으로 나가지 않게 허브 뿌리 안
// (node_modules)에 두고, 닫을 때 지운다.
export async function startHub(o: { content?: string } = {}): Promise<Hub> {
	const previous = process.env.PRESENTATION_CONTENT;
	const cacheDir = await mkdtemp(join(HUB_ROOT, 'node_modules', '.vite-hub-'));
	const release = async () => {
		if (previous === undefined) delete process.env.PRESENTATION_CONTENT;
		else process.env.PRESENTATION_CONTENT = previous;
		await rm(cacheDir, { recursive: true, force: true });
	};
	if (o.content !== undefined) process.env.PRESENTATION_CONTENT = o.content;
	else delete process.env.PRESENTATION_CONTENT;

	let restartCount = 0;
	let server: ViteDevServer;
	let url: string;
	try {
		({ server, url } = await whileStarting(async () => {
			const s = await createServer({
				configFile: `${HUB_ROOT}vite.config.ts`,
				cacheDir,
				server: { port: 0 }
			});
			const restart = s.restart.bind(s);
			s.restart = async (...args) => {
				restartCount++;
				return restart(...args);
			};
			try {
				await s.listen();
				const local = s.resolvedUrls?.local[0];
				if (!local) throw new Error('허브 서버 주소를 얻지 못했다');
				return { server: s, url: local };
			} catch (e) {
				await s.close();
				throw e;
			}
		}));
	} catch (e) {
		await release();
		throw e;
	}

	return {
		url,
		server,
		restarts: () => restartCount,
		close: async () => {
			try {
				await server.close();
			} finally {
				await release();
			}
		}
	};
}
