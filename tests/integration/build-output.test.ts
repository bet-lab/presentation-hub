import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { afterAll, expect, it } from 'vitest';

const children: ChildProcess[] = [];
afterAll(() => {
	for (const child of children) child.kill();
});

async function freePort(): Promise<number> {
	return new Promise((resolve, reject) => {
		const server = createServer();
		server.once('error', reject);
		server.listen(0, '127.0.0.1', () => {
			const { port } = server.address() as { port: number };
			server.close(() => resolve(port));
		});
	});
}

async function waitForOk(url: string): Promise<Response> {
	const deadline = Date.now() + 15_000;
	for (;;) {
		try {
			return await fetch(url);
		} catch (error) {
			if (Date.now() > deadline) throw error;
			await new Promise((resolve) => setTimeout(resolve, 100));
		}
	}
}

it('빌드 산출물에 build/index.js 와 build/builder.js 가 함께 있다', () => {
	// 두 번째 빌드가 첫 번째 산출물을 지우지 않는다
	expect(existsSync('build/index.js')).toBe(true);
	expect(existsSync('build/builder.js')).toBe(true);
});

it('서버를 띄우면 / 에 답한다', async () => {
	const port = await freePort();
	const server = spawn('node', ['build/index.js'], {
		env: { ...process.env, HOST: '127.0.0.1', PORT: String(port), HUB_PICTURES_AHEAD: '0' },
		stdio: 'ignore'
	});
	children.push(server);
	const response = await waitForOk(`http://127.0.0.1:${port}/`);
	expect(response.status).toBe(200);
});

it('빌더는 요청 한 줄에 JSON 한 줄로 답하고 끝난다', async () => {
	const builder = spawn('node', ['build/builder.js'], { stdio: ['pipe', 'pipe', 'inherit'] });
	children.push(builder);
	let stdout = '';
	builder.stdout.setEncoding('utf8');
	builder.stdout.on('data', (chunk: string) => (stdout += chunk));
	const exited = new Promise<number | null>((resolve) => builder.once('close', resolve));
	builder.stdin.end('{}\n');
	expect(await exited).toBe(0);

	// 표준 출력 전체가 JSON 한 줄이다
	expect(stdout.endsWith('\n')).toBe(true);
	expect(stdout.trimEnd().split('\n')).toHaveLength(1);
	const reply = JSON.parse(stdout);
	expect(reply).toHaveProperty('ok');
});
