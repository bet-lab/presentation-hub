import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { scanScenes } from '../../src/slices/scene-catalog/index.server.ts';
import { checkPreview } from '../../src/slices/deck-editing/index.server.ts';
import { buildGeneration, runBuilder, runBuilderProcess, stageScreen, type BuildJson } from '../../src/slices/stage-build/index.server.ts';
import { BUILDER, HUB, quietLog, tempDir } from '../helpers/build.ts';
import { HUB_THEME_CONTRACT, themeCss } from '../helpers/theme.ts';
import { copyFixtureContent } from '../helpers/content.ts';

const LIMIT = 120_000;
// 빌더가 끝난 뒤(또는 끝내라고 한 뒤) 그 프로세스 그룹이 비어야 하는 기한. child-json.server.ts 와 같다
const GROUP_DEADLINE_MS = 5000;

// 시험 쪽의 기다림은 진짜 시계로 쉰다. 제품의 시계를 가짜 시계로 쥔 시험에서도 돈다
const sleep = (ms: number): Promise<void> => delay(ms);

/** ms 안에 풀리면 그 값, 아니면 'pending' */
const within = async <T>(promise: Promise<T>, ms: number): Promise<T | 'pending'> => {
	const stop = new AbortController();
	try {
		return await Promise.race([promise, delay(ms, 'pending' as const, { signal: stop.signal })]);
	} finally {
		stop.abort();
	}
};

const cleanups: (() => Promise<void>)[] = [];
afterAll(async () => {
	for (const cleanup of cleanups.toReversed()) await cleanup();
});

const newCache = async (): Promise<string> => {
	const tmp = await tempDir('ph-cache-');
	cleanups.push(tmp.cleanup);
	return tmp.dir;
};

/** 프로세스에 신호 0 을 보낸 결과. 보낼 수 있으면 'sent', 아니면 오류 코드 */
const probe = (pid: number): string => {
	try {
		process.kill(pid, 0);
		return 'sent';
	} catch (error) {
		return error instanceof Error && 'code' in error ? String(error.code) : 'unknown';
	}
};

const sceneTs = (id: string): string =>
	[
		"import { defineScene } from '@presentation-hub/scene-kit';",
		'',
		`export default defineScene({ id: '${id}', version: 1, name: '${id}', kind: 'slide', props: {} });`,
		''
	].join('\n');

// 빌더를 직접 띄워 표준 출력 전체를 받는다
const runRaw = (input: string, env = process.env): Promise<{ code: number | null; stdout: string }> =>
	new Promise((resolve, reject) => {
		const child = spawn(process.execPath, [BUILDER], { env, stdio: ['pipe', 'pipe', 'ignore'] });
		let stdout = '';
		child.stdout.setEncoding('utf8');
		child.stdout.on('data', (chunk: string) => (stdout += chunk));
		child.on('error', reject);
		child.on('close', (code) => resolve({ code, stdout }));
		child.stdin.end(input);
	});

describe('빌더 프로세스', () => {
	it('build/builder.js 가 있다', () => {
		expect(existsSync(BUILDER)).toBe(true);
	});

	it('시험 허브와 운영 허브가 같은 세대에 같은 장면과 플레이어를 묶는다', async () => {
		const content = await copyFixtureContent();
		cleanups.push(content.cleanup);
		const manifest = async (nodeEnv: string) => {
			// 캐시를 같이 쓰면 두 번째 빌더가 첫 번째의 파일을 그대로 읽는다.
			const req = { hubRoot: HUB, contentRoot: content.root, cacheDir: await newCache() };
			const { code, stdout } = await runRaw(JSON.stringify(req), { ...process.env, NODE_ENV: nodeEnv });
			expect(code).toBe(0);
			const reply: BuildJson = JSON.parse(stdout);
			if (!reply.ok) throw new Error(JSON.stringify(reply.errors));
			expect(reply.manifest.signatures).toBeDefined();
			return reply.manifest;
		};
		expect(await manifest('test')).toEqual(await manifest('production'));
	});

	it('빌더 프로세스가 같은 manifest 를 돌려준다', async () => {
		const content = await copyFixtureContent();
		cleanups.push(content.cleanup);
		// 캐시를 따로 두어 두 쪽이 저마다 빌드한다
		const inProcess = await buildGeneration({ hubRoot: HUB, contentRoot: content.root, cacheDir: await newCache() }, scanScenes, HUB_THEME_CONTRACT, quietLog);
		const viaProcess = await runBuilderProcess(
			{ hubRoot: HUB, contentRoot: content.root, cacheDir: await newCache() },
			{ builderJs: BUILDER, timeoutMs: LIMIT }
		);
		expect(inProcess.ok).toBe(true);
		expect(viaProcess.ok).toBe(true);
		if (!inProcess.ok || !viaProcess.ok) return;
		expect(viaProcess.manifest).toEqual(inProcess.manifest);
		expect(viaProcess.themeErrors).toEqual(inProcess.themeErrors);
	});

	it('설치가 도는 빌드에서도 빌더의 표준 출력 전체가 JSON 한 줄이다', async () => {
		// 사본에는 설치 표식이 없어 빌더가 설치부터 한다
		const content = await copyFixtureContent();
		cleanups.push(content.cleanup);
		expect(existsSync(join(content.root, 'node_modules/.hub-install-hash'))).toBe(false);
		const req = { hubRoot: HUB, contentRoot: content.root, cacheDir: await newCache() };
		const { code, stdout } = await runRaw(`${JSON.stringify(req)}\n`);
		expect(code).toBe(0);
		expect(existsSync(join(content.root, 'node_modules/.hub-install-hash'))).toBe(true);
		expect(stdout.endsWith('\n')).toBe(true);
		expect(stdout.slice(0, -1).split('\n')).toHaveLength(1);
		expect(JSON.parse(stdout)).toMatchObject({ ok: true });
	});

	it('JSON 이 아닌 요청에는 ok: false 한 줄로 답한다', async () => {
		const { code, stdout } = await runRaw('이것은 JSON 이 아니다\n');
		expect(code).toBe(0);
		expect(stdout.slice(0, -1).split('\n')).toHaveLength(1);
		expect(JSON.parse(stdout)).toMatchObject({ ok: false, errors: [{ rule: 'invalid-request' }] });
	});

	it('장면과 테마의 id 가 constructor·prototype 이어도 빌더의 답, 캐시의 manifest, 장면 화면의 세대에 남는다', async () => {
		const content = await copyFixtureContent();
		cleanups.push(content.cleanup);
		for (const id of ['constructor', 'prototype']) {
			await mkdir(join(content.root, 'scenes', id), { recursive: true });
			await writeFile(join(content.root, 'scenes', id, 'scene.ts'), sceneTs(id));
			await writeFile(join(content.root, 'scenes', id, 'Scene.svelte'), `<p>${id}</p>\n`);
			await mkdir(join(content.root, 'themes', id), { recursive: true });
			await writeFile(join(content.root, 'themes', id, 'theme.css'), themeCss(id));
		}
		const req = { hubRoot: HUB, contentRoot: content.root, cacheDir: await newCache() };
		// 처음은 빌더가 세대를 만들고, 다음은 같은 캐시의 manifest.json 을 읽어 답한다
		for (const round of ['빌드', '캐시']) {
			const reply = await runBuilderProcess(req, { builderJs: BUILDER, timeoutMs: LIMIT });
			if (!reply.ok) throw new Error(`${round}: ${JSON.stringify(reply.errors)}`);
			for (const id of ['constructor', 'prototype']) {
				expect(Object.hasOwn(reply.manifest.scenes, id), `${round} 장면 ${id}`).toBe(true);
				expect(Object.hasOwn(reply.manifest.themes, id), `${round} 테마 ${id}`).toBe(true);
			}
			const screen = stageScreen({ generation: reply, lastBuild: null }, checkPreview);
			expect(screen.generation?.scenes.map((s) => s.id)).toEqual(expect.arrayContaining(['constructor', 'prototype']));
		}
	});

	it('빌더가 제한 시간을 넘기면 프로세스를 끝내고 compile-failed 를 돌려준다', async () => {
		const started = Date.now();
		const { reply: result } = await runBuilder(
			{ hubRoot: HUB, contentRoot: await newCache(), cacheDir: await newCache() },
			{ builderJs: BUILDER, timeoutMs: 1 }
		);
		expect(result).toMatchObject({ ok: false, errors: [{ rule: 'compile-failed' }] });
		expect(result).toMatchObject({ interrupted: 'timeout' });
		expect(Date.now() - started).toBeLessThan(10_000);
	});

	// 빌더가 제 그룹에 자식(설치처럼)을 띄워 둔 채 스스로 끝난다. 끝나는 방식은 종료 코드 3 과 답을 쓴 뒤의 정상 종료다
	for (const exit of [
		{ name: '종료 코드 3 으로', code: 3, reply: '' },
		{ name: '답을 쓰고 정상으로', code: 0, reply: '{"ok":false,"errors":[]}' }
	]) {
		it(`빌더가 띄운 자식이 도는 채로 빌더가 ${exit.name} 끝나도, 돌려받을 때 그 자식은 이미 끝났다`, async () => {
			const tmp = await tempDir('ph-orphan-');
			cleanups.push(tmp.cleanup);
			const pidFile = join(tmp.dir, 'grandchild.pid');
			const builder = join(tmp.dir, 'builder.mjs');
			await writeFile(
				builder,
				[
					"import { spawn } from 'node:child_process';",
					"import { writeFileSync } from 'node:fs';",
					"const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });",
					`writeFileSync(${JSON.stringify(pidFile)}, String(child.pid));`,
					`process.stdout.write(${JSON.stringify(exit.reply === '' ? '' : `${exit.reply}\n`)}, () => process.exit(${exit.code}));`,
					''
				].join('\n')
			);
			let grandchild = 0;
			try {
				const run = await runBuilder(
					{ hubRoot: HUB, contentRoot: tmp.dir, cacheDir: tmp.dir },
					{ builderJs: builder, timeoutMs: LIMIT }
				);
				grandchild = Number(await readFile(pidFile, 'utf8'));
				expect(grandchild).toBeGreaterThan(0);
				expect(run.reply.ok).toBe(false);
				// 돌려받은 때에 그 자식은 끝나 거둬졌다(신호를 보낼 수 없다, ESRCH). 걸린 시간은 재지 않는다.
				// 그룹이 기한 안에 비지 않은 경우의 답은 아래 builder-cleanup-failed 시험이 따로 본다
				expect(probe(grandchild)).toBe('ESRCH');
			} finally {
				// 시험이 실패해도 띄운 자식이 남지 않게, 적힌 pid 하나만 끝낸다
				if (grandchild > 0 && probe(grandchild) === 'sent') process.kill(grandchild, 'SIGKILL');
			}
		});
	}

	// 빌더가 그룹 밖(새 세션)으로 자식을 띄워 제 표준 출력을 물려준 뒤 바로 끝난다. 빌더는 끝났지만 표준 출력은 그 자식이
	// 쥐고 있어 닫히지 않는다. 그래도 제한 시간과 멈추라는 신호는 그룹의 기한 안에 돌려준다
	const escapingBuilder = async (): Promise<{ builder: string; dir: string; read(): Promise<{ builder: number; holder: number }> }> => {
		const tmp = await tempDir('ph-holder-');
		cleanups.push(tmp.cleanup);
		const pids = join(tmp.dir, 'pids.json');
		const builder = join(tmp.dir, 'builder.mjs');
		await writeFile(
			builder,
			[
				"import { spawn } from 'node:child_process';",
				"import { writeFileSync } from 'node:fs';",
				"const holder = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: ['ignore', 'inherit', 'ignore'] });",
				`writeFileSync(${JSON.stringify(pids)}, JSON.stringify({ builder: process.pid, holder: holder.pid }));`,
				'holder.unref();',
				'process.exit(0);',
				''
			].join('\n')
		);
		const read = async (): Promise<{ builder: number; holder: number }> => {
			const deadline = Date.now() + 30_000;
			for (;;) {
				const text = await readFile(pids, 'utf8').catch(() => '');
				if (text !== '') return JSON.parse(text);
				if (Date.now() > deadline) throw new Error('빌더가 pid 를 적지 않았다');
				await sleep(20);
			}
		};
		return { builder, dir: tmp.dir, read };
	};

	it('빌더가 끝난 뒤 그룹 밖의 자식이 표준 출력을 쥐고 있어도, 제한 시간에 compile-failed 로 돌려준다', async () => {
		const { builder, dir, read } = await escapingBuilder();
		let holder = 0;
		// 제한 시간의 시계(자식을 띄울 때 돈다)를 가짜 시계로 쥔다. 빌더가 손자를 띄우고 끝난 것을 본 뒤에 제한을 지나게 해,
		// 빌더가 늦게 떠도 '빌더는 끝났고 출력만 닫히지 않은' 경우를 본다. 제한 시간 값은 그대로다
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		try {
			const running = runBuilderProcess({ hubRoot: HUB, contentRoot: dir, cacheDir: dir }, { builderJs: builder, timeoutMs: 1000 });
			let settled = false;
			void running.then(() => (settled = true));
			const written = await read();
			holder = written.holder;
			const deadline = Date.now() + 30_000;
			while (probe(written.builder) === 'sent') {
				if (Date.now() > deadline) throw new Error('빌더가 끝나지 않았다');
				await sleep(20);
			}
			// 빌더는 끝났지만 표준 출력이 닫히지 않아 아직 돌려주지 않았다
			expect(settled).toBe(false);
			// 제한 시간만큼만 시계를 진행시킨다. 그룹의 기한(5초)까지 가지 않고 돌려준다
			await vi.advanceTimersByTimeAsync(1000);
			const result = await within(running, GROUP_DEADLINE_MS);
			expect(result).not.toBe('pending');
			expect(result).toMatchObject({ ok: false, errors: [{ rule: 'compile-failed' }] });
			expect(JSON.stringify(result)).toContain('제한 시간');
			expect(JSON.stringify(result)).toContain('표준 출력이 닫히지 않았다');
			// 돌려받을 때 표준 출력을 쥔 자식은 아직 살아 있었다
			expect(probe(holder)).toBe('sent');
		} finally {
			vi.useRealTimers();
			// 그룹 밖의 자식은 그룹째 끝나지 않으므로, 적힌 pid 하나만 끝낸다
			if (holder > 0 && probe(holder) === 'sent') process.kill(holder, 'SIGKILL');
		}
	});

	it('빌더가 끝난 뒤 그룹 밖의 자식이 표준 출력을 쥐고 있어도, 멈추라는 신호에 그룹의 기한 안에 돌려준다', async () => {
		const { builder, dir, read } = await escapingBuilder();
		let holder = 0;
		try {
			const stop = new AbortController();
			const running = runBuilderProcess(
				{ hubRoot: HUB, contentRoot: dir, cacheDir: dir },
				{ builderJs: builder, timeoutMs: LIMIT, signal: stop.signal }
			);
			const written = await read();
			holder = written.holder;
			// 빌더가 끝나 거둬진 뒤에 멈춘다
			const deadline = Date.now() + 30_000;
			while (probe(written.builder) === 'sent') {
				if (Date.now() > deadline) throw new Error('빌더가 끝나지 않았다');
				await sleep(20);
			}
			const aborted = Date.now();
			stop.abort();
			const result = await within(running, GROUP_DEADLINE_MS + 1000);
			expect(result).not.toBe('pending');
			expect(result).toMatchObject({ ok: false, errors: [{ rule: 'compile-failed' }] });
			expect(JSON.stringify(result)).toContain('멈추라는 신호');
			expect(Date.now() - aborted).toBeLessThan(GROUP_DEADLINE_MS);
			expect(probe(holder)).toBe('sent');
		} finally {
			if (holder > 0 && probe(holder) === 'sent') process.kill(holder, 'SIGKILL');
		}
	});

	// 운영체제가 그룹을 늦게 거두는 것을 흉내 낸다. held 인 동안 그룹에 보낸 신호 0 에 '아직 있다' 로 답하고, 그 밖의 신호는
	// 그대로 보낸다. 빌더는 답을 쓰고 바로 끝나므로 실제 그룹은 비어 있다
	it('빌더의 그룹이 기한 안에 비지 않으면 builder-cleanup-failed 로 돌려주고, 남은 그룹은 빈 뒤에야 비었다고 한다', async () => {
		const tmp = await tempDir('ph-linger-');
		cleanups.push(tmp.cleanup);
		const builder = join(tmp.dir, 'builder.mjs');
		await writeFile(builder, 'process.stdout.write(\'{"ok":false,"errors":[]}\\n\', () => process.exit(0));\n');
		let held = true;
		const kill = process.kill.bind(process);
		const spy = vi
			.spyOn(process, 'kill')
			.mockImplementation((pid: number, signal?: string | number) => (held && pid < 0 && signal === 0 ? true : kill(pid, signal)));
		try {
			const started = Date.now();
			const run = await runBuilder({ hubRoot: HUB, contentRoot: tmp.dir, cacheDir: tmp.dir }, { builderJs: builder, timeoutMs: LIMIT });
			const took = Date.now() - started;
			expect(run.reply).toMatchObject({ ok: false, errors: [{ rule: 'builder-cleanup-failed', scene: null }] });
			expect(JSON.stringify(run.reply)).toContain('끝내지 못했다');
			expect(took).toBeGreaterThanOrEqual(GROUP_DEADLINE_MS);
			expect(took).toBeLessThan(GROUP_DEADLINE_MS + 2000);
			const lingering = run.lingering;
			if (lingering === null) throw new Error('남은 그룹을 돌려주지 않았다');

			// 그만두라는 신호가 오면 기다리기를 그만둔다
			const quit = new AbortController();
			const quitting = lingering.gone(quit.signal);
			quit.abort();
			expect(await within(quitting, 500)).toBe(false);

			let gone: boolean | null = null;
			const waiting = lingering.gone().then((result) => {
				gone = result;
			});
			await sleep(1000);
			expect(gone).toBeNull();
			const released = Date.now();
			held = false;
			await waiting;
			expect(gone).toBe(true);
			// 다시 보는 간격은 늘어나도 2초를 넘지 않는다
			expect(Date.now() - released).toBeLessThan(2500);
		} finally {
			spy.mockRestore();
		}
	});

	it('멈추라는 신호 뒤 빌더가 기한 안에 끝나도 그룹이 남으면, 남은 그룹을 넘긴 뒤로는 그룹을 더 보지 않는다', async () => {
		const tmp = await tempDir('ph-linger-');
		cleanups.push(tmp.cleanup);
		const builder = join(tmp.dir, 'builder.mjs');
		// 그룹에 보낸 끝내기가 닿지 않은 것처럼, 빌더는 조금 더 돌다가 스스로 끝난다
		await writeFile(builder, 'setTimeout(() => {}, 2300);\n');
		let groupChecks = 0;
		const kill = process.kill.bind(process);
		const spy = vi.spyOn(process, 'kill').mockImplementation((pid: number, signal?: string | number) => {
			if (pid >= 0) return kill(pid, signal);
			groupChecks += 1;
			return true;
		});
		try {
			const stop = new AbortController();
			setTimeout(() => stop.abort(), 200);
			const run = await runBuilder(
				{ hubRoot: HUB, contentRoot: tmp.dir, cacheDir: tmp.dir },
				{ builderJs: builder, timeoutMs: LIMIT, signal: stop.signal }
			);
			expect(run.reply).toMatchObject({ ok: false, errors: [{ rule: 'builder-cleanup-failed' }] });
			expect(run.lingering).not.toBeNull();
			const handedOver = groupChecks;
			await sleep(500);
			// 남은 그룹을 다시 보는 일은 넘겨받은 쪽(lingering.gone)의 몫이다
			expect(groupChecks).toBe(handedOver);
		} finally {
			spy.mockRestore();
		}
	});

	it('빌더 프로세스가 죽어도 부른 쪽은 던지지 않고 ok: false 를 받는다', async () => {
		const tmp = await tempDir('ph-crash-');
		cleanups.push(tmp.cleanup);
		const crash = join(tmp.dir, 'crash.mjs');
		await writeFile(crash, "process.stderr.write('crash-detail-mark\\n');\nprocess.stdout.write('{\"ok\":');\nprocess.exit(3);\n");
		const result = await runBuilderProcess(
			{ hubRoot: HUB, contentRoot: tmp.dir, cacheDir: tmp.dir },
			{ builderJs: crash, timeoutMs: LIMIT }
		);
		expect(result).toMatchObject({ ok: false, errors: [{ rule: 'compile-failed' }] });
		// 자식의 표준 오류는 이 프로세스로 흘리지 않고, 끝부분을 실패의 까닭에 싣는다
		expect(result.ok || result.errors[0]?.message).toContain('crash-detail-mark');
	});
});
