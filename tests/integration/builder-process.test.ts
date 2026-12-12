import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { scanScenes } from '../../src/slices/scene-catalog/index.server.ts';
import { buildGeneration, runBuilderProcess, stageScreen } from '../../src/slices/stage-build/index.server.ts';
import { BUILDER, HUB, quietLog, tempDir } from '../helpers/build.ts';
import { copyFixtureContent } from '../helpers/content.ts';

const LIMIT = 120_000;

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
const runRaw = (input: string): Promise<{ code: number | null; stdout: string }> =>
	new Promise((resolve, reject) => {
		const child = spawn(process.execPath, [BUILDER], { stdio: ['pipe', 'pipe', 'ignore'] });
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

	it('빌더 프로세스가 같은 manifest 를 돌려준다', async () => {
		const content = await copyFixtureContent();
		cleanups.push(content.cleanup);
		// 캐시를 따로 두어 두 쪽이 저마다 빌드한다
		const inProcess = await buildGeneration({ hubRoot: HUB, contentRoot: content.root, cacheDir: await newCache() }, scanScenes, quietLog);
		const viaProcess = await runBuilderProcess(
			{ hubRoot: HUB, contentRoot: content.root, cacheDir: await newCache() },
			{ builderJs: BUILDER, timeoutMs: LIMIT }
		);
		expect(inProcess.ok).toBe(true);
		expect(viaProcess.ok).toBe(true);
		if (!inProcess.ok || !viaProcess.ok) return;
		expect(viaProcess.manifest).toEqual(inProcess.manifest);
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
			await writeFile(join(content.root, 'themes', id, 'theme.css'), `:root { --${id}: 1; }\n`);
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
			const screen = stageScreen({ generation: reply, lastBuild: null });
			expect(screen.generation?.scenes.map((s) => s.id)).toEqual(expect.arrayContaining(['constructor', 'prototype']));
		}
	});

	it('빌더가 제한 시간을 넘기면 프로세스를 끝내고 compile-failed 를 돌려준다', async () => {
		const started = Date.now();
		const result = await runBuilderProcess(
			{ hubRoot: HUB, contentRoot: await newCache(), cacheDir: await newCache() },
			{ builderJs: BUILDER, timeoutMs: 1 }
		);
		expect(result).toMatchObject({ ok: false, errors: [{ rule: 'compile-failed' }] });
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
				const result = await runBuilderProcess(
					{ hubRoot: HUB, contentRoot: tmp.dir, cacheDir: tmp.dir },
					{ builderJs: builder, timeoutMs: LIMIT }
				);
				grandchild = Number(await readFile(pidFile, 'utf8'));
				expect(grandchild).toBeGreaterThan(0);
				expect(result.ok).toBe(false);
				// 끝나고 거둔 프로세스에는 신호를 보낼 수 없다(ESRCH)
				expect(probe(grandchild)).toBe('ESRCH');
			} finally {
				// 시험이 실패해도 띄운 자식이 남지 않게, 적힌 pid 하나만 끝낸다
				if (grandchild > 0 && probe(grandchild) === 'sent') process.kill(grandchild, 'SIGKILL');
			}
		});
	}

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
