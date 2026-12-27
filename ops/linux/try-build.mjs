// update.sh 전용. 새로 빌드한 허브를 도는 허브와 겹치지 않게 빈 포트와 빈 폴더로 띄워, 예제 내용의 덱 목록이 나오는지 본다.
//   node try-build.mjs <체크아웃> <캐시와 데이터를 둘 폴더>
// 되면 0 으로, 아니면 까닭을 표준 오류에 내고 1 로 끝난다. 때를 넘겼거나 고른 포트를 그사이 빼앗겨 새 판의 잘못인지 모르면 2 다.
// 어느 쪽이든 띄운 허브를 끝내고 나온다.
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

/** 뜨고, 예제의 장면을 모두 빌드해 목록을 낼 때까지 기다리는 시간. 바쁜 기기에서 우선순위를 낮춰 돌므로 넉넉히 둔다 */
const LIMIT_MS = 5 * 60_000;
/** 끝내라고 알린 뒤 강제로 끝내기까지 기다리는 시간 */
const STOP_MS = 15_000;

const [checkout, scratch] = process.argv.slice(2);

const port = await new Promise((resolve, reject) => {
	const server = createServer().once('error', reject).listen(0, '127.0.0.1', () => {
		const { port } = server.address();
		server.close(() => resolve(port));
	});
});
// 도는 허브의 내용, 원격, 진단값이 시험용 허브로 들어가지 않게 허브의 설정은 물려받지 않는다
const inherited = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('HUB_')));
const hub = spawn(process.execPath, ['build/index.js'], {
	cwd: checkout,
	// 허브가 띄운 프로세스까지 함께 끝낼 수 있게 묶음을 따로 만든다
	detached: true,
	stdio: ['ignore', 'pipe', 'pipe'],
	env: {
		...inherited, HOST: '127.0.0.1', PORT: String(port), PRESENTATION_CONTENT: join(checkout, 'examples/content'),
		HUB_CACHE_DIR: join(scratch, 'cache'), HUB_DATA_DIR: join(scratch, 'data'), SHUTDOWN_TIMEOUT: '5'
	}
});
let output = '';
for (const stream of [hub.stdout, hub.stderr]) stream.on('data', (chunk) => (output = (output + chunk).slice(-2000)));
let ended = null;
const exited = new Promise((resolve) => {
	hub.once('error', (error) => resolve((ended = error.message)));
	hub.once('exit', (code, signal) => resolve((ended = `종료 코드 ${code ?? signal}`)));
});

/** 띄운 허브와 그 자식에 신호를 보낸다. 이미 없으면 넘어간다 */
const signal = (name) => {
	try {
		process.kill(-hub.pid, name);
	} catch {
		// 보낼 곳이 없다
	}
};
async function stop() {
	if (hub.pid === undefined) return;
	signal('SIGTERM');
	await Promise.race([exited, sleep(STOP_MS, undefined, { ref: false })]);
	signal('SIGKILL');
	await exited;
}
// 묶음이 달라 터미널의 Ctrl+C 가 허브에 닿지 않는다
for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(name, () => void stop().then(() => process.exit(1)));

/** 답을 받을 때까지 다시 묻는다. 서버가 끝났거나 때를 넘기면 던진다 */
async function answer(path) {
	const signal = AbortSignal.timeout(Math.max(deadline - Date.now(), 1));
	for (;;) {
		if (ended !== null) throw new Error(`허브가 뜨지 않고 끝났다(${ended})`);
		if (signal.aborted) {
			late = true;
			throw new Error(`허브가 ${LIMIT_MS / 60_000}분 안에 ${path} 를 내지 않았다`);
		}
		const response = await fetch(`http://127.0.0.1:${port}${path}`, { redirect: 'manual', signal }).catch(() => null);
		if (response?.status === 200) return response;
		if (response) throw new Error(`${path} 가 200 으로 답하지 않는다(${response.status})`);
		await sleep(200);
	}
}

const deadline = Date.now() + LIMIT_MS;
let late = false;
let problem = null;
try {
	await (await answer('/decks')).body?.cancel();
	// 화면은 장면을 빌드하지 못해도 200 이다. 목록은 첫 빌드를 기다리고, 빌드하지 못했으면 generation 이 비어 있다
	const { generation } = await (await answer('/decks.json')).json();
	if (!generation) problem = '예제의 장면을 빌드하지 못했다';
} catch (error) {
	problem = error.message;
}
await stop();
if (problem !== null) {
	console.error([problem, output.trim()].filter(Boolean).join('\n'));
	process.exitCode = late || output.includes('EADDRINUSE') ? 2 : 1;
}
