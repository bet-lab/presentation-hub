import { randomUUID } from 'node:crypto';
import { link, lstat, mkdtemp, readdir, readFile, rename, rm, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createServer, type ViteDevServer } from 'vite';

type DepsOptimizer = NonNullable<ViteDevServer['environments'][string]['depsOptimizer']>;

const HUB_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const MODULES = join(HUB_ROOT, 'node_modules');
const START_LOCK = join(MODULES, '.hub-start.lock');
// 이 도우미가 node_modules 에 두는 임시 이름. 모두 만든 프로세스의 번호를 담는다.
//   .vite-hub-<번호>-…   허브 하나의 의존성 캐시
//   .hub-lock-<번호>-…   잠금을 걸기 전에 다 써 둔 잠금 파일, 또는 버려진 잠금을 치우려고 옮긴 것
const LEFTOVER_RE = /^\.(?:vite-hub|hub-lock)-(\d+)-/;
// 잠금을 쥔 프로세스가 살아 있어도 이보다 오래 쥐었으면 버려진 것으로 본다(끝난 프로세스의 번호를 다른
// 프로세스가 물려받은 경우). 허브 하나가 뜨는 데는 몇 초면 된다.
const STALE_LOCK_MS = 15_000;
// 잠금을 기다리는 시간. 허브를 띄우는 시험 도구의 제한 시간(vitest.config.ts 의 integration hookTimeout,
// playwright.config.ts 의 timeout)이 이보다 길어야 한다.
const LOCK_WAIT_MS = 30_000;
// 닫기 전에 의존성 최적화가 끝나기를 기다리는 시간의 상한. 보통은 1~2 초 안에 끝난다.
const SETTLE_MS = 30_000;

export type Hub = {
	url: string;
	server: ViteDevServer;
	restarts(): number;
	close(): Promise<void>;
};

// 이 프로세스가 띄운 허브와 뜨는 중인 허브. closeAllHubs 가 모두 거둔다.
const open = new Set<Hub>();
const starting = new Set<Promise<void>>();
// closeAllHubs 가 부를 때마다 하나 는다. 그 앞에 시작한 허브는 뜨는 대로 닫고 실패로 돌려준다.
let generation = 0;

// 이 프로세스가 띄운 허브를 모두 닫는다. 뜨는 중인 허브는 거둬들이고 그 시작이 끝나기를 기다린다.
// 제한 시간에 걸린 시험은 startHub 의 결과를 받지 못해 닫지도 못한다. 시험 도구의 마무리 훅에서 부른다.
// 닫을 때 PRESENTATION_CONTENT 를 되돌리므로 나중에 띄운 것부터 하나씩 닫는다.
export async function closeAllHubs(): Promise<void> {
	generation++;
	await Promise.all(starting);
	let first: unknown;
	for (const hub of [...open].toReversed()) {
		try {
			await hub.close();
		} catch (e) {
			first ??= e;
		}
	}
	if (first) throw first;
}

// 허브 개발 서버를 빈 포트로 띄운다. content 를 주면 내용 리포 경로로 쓴다.
// content 가 없으면 앞선 호출의 값을 물려받지 않도록 PRESENTATION_CONTENT 를 지운다.
// 설정은 재시작 때 다시 읽으므로 서버가 닫힐 때까지 값을 두고, close 에서 원래 값으로 되돌린다.
//
// 의존성 캐시는 허브마다 따로 둔다. 같은 시각에 뜬 허브들이 캐시를 함께 쓰면, 한 허브가 의존성을 다시 묶으며
// 캐시를 지우는 사이에 다른 허브의 페이지가 모듈을 받지 못한다. 허용 경로 밖으로 나가지 않게 허브 뿌리 안
// (node_modules)에 두고, 닫을 때 지운다. 끝난 프로세스가 남긴 캐시는 다음 시작에서 지운다.
export function startHub(o: { content?: string } = {}): Promise<Hub> {
	const started = launch(o, generation);
	const settled = started.then(
		() => undefined,
		() => undefined
	);
	starting.add(settled);
	void settled.then(() => starting.delete(settled));
	return started;
}

async function launch(o: { content?: string }, mine: number): Promise<Hub> {
	const abandoned = () => generation !== mine;
	await sweepLeftovers();
	const previous = process.env.PRESENTATION_CONTENT;
	const cacheDir = await mkdtemp(join(MODULES, `.vite-hub-${process.pid}-`));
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
		({ server, url } = await whileStarting(abandoned, async () => {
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
				if (abandoned()) throw new Error('허브를 띄우는 중에 거둬들였다');
				const local = s.resolvedUrls?.local[0];
				if (!local) throw new Error('허브 서버 주소를 얻지 못했다');
				return { server: s, url: local };
			} catch (e) {
				await closeServer(s);
				throw e;
			}
		}));
	} catch (e) {
		await release();
		throw e;
	}

	let closed: Promise<void> | undefined;
	const hub: Hub = {
		url,
		server,
		restarts: () => restartCount,
		close: () =>
			(closed ??= (async () => {
				open.delete(hub);
				try {
					await closeServer(server);
				} finally {
					await release();
				}
			})())
	};
	open.add(hub);
	return hub;
}

// Vite 의 의존성 최적화는 서버가 뜬 뒤 뒤에서 돌며, 묶은 파일을 캐시 폴더의 deps_temp_* 에 쓴다. server.close() 는
// 진행 중인 묶음에 취소를 걸 뿐 쓰기가 끝나기를 기다리지 않고, 닫는 사이에 훑기가 끝나 새로 시작한 묶음은 취소하지도
// 않는다. 그래서 막 띄운 허브를 바로 닫으면 닫은 뒤에도 캐시에 파일이 써져, 지운 캐시 폴더가 되살아나거나 지우는 중에
// ENOTEMPTY 가 난다(느린 기계에서 잘 드러난다). 닫기 전에 환경마다 진행 중인 최적화가 끝나기를 기다린다.
async function closeServer(server: ViteDevServer): Promise<void> {
	// 기다림이 실패해도 서버는 닫는다.
	const settled = Promise.all(Object.values(server.environments).map((env) => settleOptimizer(env.depsOptimizer))).catch(() => {});
	await Promise.race([settled, sleep(SETTLE_MS, undefined, { ref: false })]);
	await server.close();
}

// 훑기가 끝나고, 찾은 의존성마다 걸린 처리(processing)가 모두 끝날 때까지 기다린다. 처리는 묶은 파일을 쓰고 캐시에
// 옮긴 뒤에 끝난다. 기다리는 사이에 새 의존성이 생기면 그것도 기다린다.
async function settleOptimizer(optimizer: DepsOptimizer | undefined): Promise<void> {
	if (!optimizer) return;
	const awaited = new Set<Promise<void>>();
	for (;;) {
		await optimizer.scanProcessing;
		const pending = Object.values(optimizer.metadata.discovered).flatMap((dep) =>
			dep.processing && !awaited.has(dep.processing) ? [dep.processing] : []
		);
		if (pending.length === 0) return;
		for (const p of pending) awaited.add(p);
		await Promise.all(pending);
	}
}

// SvelteKit 은 개발 서버가 뜰 때 .svelte-kit/types/route_meta_data.json 을 읽고 잠금 없이 다시 쓴다.
// 같은 시각에 뜬 다른 허브가 쓰다 만 그 파일을 읽으면 라우트 목록을 만들지 못해 그 허브의 페이지가 뜨지 않는다.
// Playwright 작업자는 서로 다른 프로세스이므로, 허브를 띄우는 동안만 프로세스 사이 잠금을 잡는다.
//
// 잠금은 "<프로세스 번호> <무작위>" 를 담은 파일이다. 다 써 둔 파일을 link 로 한 번에 걸어, 내용 없는 잠금이
// 보이지 않게 한다. 쥔 프로세스가 끝났거나 너무 오래 쥐었으면 기다리지 않고 치운다.
async function whileStarting<T>(abandoned: () => boolean, start: () => Promise<T>): Promise<T> {
	const token = `${process.pid} ${randomUUID()}`;
	const draft = join(MODULES, `.hub-lock-${process.pid}-${randomUUID()}`);
	await writeFile(draft, token);
	try {
		const deadline = Date.now() + LOCK_WAIT_MS;
		for (;;) {
			if (abandoned()) throw new Error('허브를 띄우기 전에 거둬들였다');
			// 잠금의 나이는 건 때부터 센다
			const now = new Date();
			await utimes(draft, now, now);
			try {
				await link(draft, START_LOCK);
				break;
			} catch (e) {
				if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
			}
			const held = await heldLock();
			if (!held) continue;
			if (held.stale) await breakLock(held.text);
			else if (Date.now() > deadline)
				throw new Error(`허브를 띄우는 잠금을 얻지 못했다. 프로세스 ${held.pid} 가 쥐고 있다: ${START_LOCK}`);
			else await sleep(50);
		}
	} finally {
		await rm(draft, { force: true });
	}
	try {
		return await start();
	} finally {
		// 잠금이 아직 이 시작의 것일 때만 푼다
		const now = await readFile(START_LOCK, 'utf8').catch(() => null);
		if (now === token) await rm(START_LOCK, { force: true });
	}
}

// 지금 걸린 잠금. 없으면 null 이다. 읽을 수 없거나 꼴이 다른 잠금(앞선 도우미가 남긴 폴더 등)은 버려진 것으로 본다.
async function heldLock(): Promise<{ text: string; pid: number; stale: boolean } | null> {
	let text = '';
	let age: number;
	try {
		const s = await lstat(START_LOCK);
		age = Date.now() - s.mtimeMs;
		if (s.isFile()) text = await readFile(START_LOCK, 'utf8');
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
		throw e;
	}
	const pid = Number(/^(\d+) /.exec(text)?.[1]);
	const stale = !Number.isSafeInteger(pid) || !alive(pid) || age > STALE_LOCK_MS;
	return { text, pid, stale };
}

// 버려진 잠금을 치운다. 먼저 다른 이름으로 옮겨, 그사이 다른 프로세스가 새로 건 잠금을 지우지 않게 한다.
// 옮긴 것이 본 것과 다르면(그사이 바뀌었으면) 되돌린다.
async function breakLock(seen: string): Promise<void> {
	const moved = join(MODULES, `.hub-lock-${process.pid}-${randomUUID()}`);
	try {
		await rename(START_LOCK, moved);
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code === 'ENOENT') return;
		throw e;
	}
	const got = await readFile(moved, 'utf8').catch(() => '');
	if (got !== seen) await link(moved, START_LOCK).catch(() => undefined);
	await rm(moved, { recursive: true, force: true });
}

// 끝난 프로세스가 남긴 캐시와 잠금 조각을 지운다(시험이 죽어 닫지 못한 허브의 것).
async function sweepLeftovers(): Promise<void> {
	for (const name of await readdir(MODULES)) {
		const pid = Number(LEFTOVER_RE.exec(name)?.[1]);
		if (Number.isSafeInteger(pid) && !alive(pid)) await rm(join(MODULES, name), { recursive: true, force: true });
	}
}

// 프로세스가 살아 있는가. 신호 0 은 보내지 않고 있는지만 본다. 권한이 없다(EPERM)는 것은 살아 있다는 뜻이다.
function alive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (e) {
		return (e as NodeJS.ErrnoException).code === 'EPERM';
	}
}
