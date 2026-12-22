/** 실제 허브와 CLI가 함께 쓰는 작업 사본 시험의 격리 환경. */
import { execFile } from 'node:child_process';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { devNull } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { expect, test as base, type TestInfo } from '@playwright/test';
import { webkit } from 'playwright';
import { HUB, tempDir } from './build.ts';
import { cleanAll } from './clean-all.ts';
import { deckJson, putDeck } from './decks.ts';
import { startHub, type Hub } from './hub.ts';

export const DECK = 'working-copy';
export const DECK_FILE = `decks/${DECK}/deck.json`;
export const SCENE_FILE = 'scenes/sample-card/Scene.svelte';
export const ATTACHMENT = 'notes/attachment.bin';
export const NOTES = 'notes/outline.txt';
export const ORIGINAL_TITLE = '라이브의 첫 제목';

const exec = promisify(execFile);
const gitSettings = { GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: '1', GIT_OPTIONAL_LOCKS: '0' };

/** 브라우저에서 제목을, 촬영 결과에서 장면의 배경색을 확인할 수 있는 한 장짜리 덱. */
export function deck(title: string): string {
	return deckJson({
		id: DECK, title,
		segments: [{ id: 'card', scene: 'sample-card', sceneVersion: 1, seed: 1, props: { title }, beats: [] }]
	});
}

type Experiment = { root: string; url: string; commit: string; output: string };

class WorkingCopySite {
	private hub: Hub | undefined;
	private readonly log: object[] = [];
	private readonly cliEnv: NodeJS.ProcessEnv;
	private readonly cache: string;
	readonly root: string;

	/** 설치·캐시·내용과 Git 환경을 시험 폴더 하나에 묶는다. */
	constructor(private readonly dir: string, private readonly info: TestInfo, private readonly engine: string) {
		this.root = join(dir, 'content');
		this.cache = join(dir, 'cache');
		const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
		this.cliEnv = {
			...env, ...gitSettings,
			HOME: dir, XDG_CONFIG_HOME: join(dir, 'config'),
			PATH: dirname(process.execPath) + delimiter + (process.env.PATH ?? '')
		};
	}

	/** 배정된 서버의 루프백 주소. 재시작마다 새 포트를 쓴다. */
	get url(): string {
		if (!this.hub) throw new Error('시험 허브가 시작되지 않았습니다.');
		return this.hub.url;
	}

	/** 유일한 수동 Git 쓰기인 픽스처 초기화. 이후 편집은 파일과 제품 명령으로만 한다. */
	async seed(): Promise<void> {
		await mkdir(this.root);
		const sample = join(HUB, 'examples/content');
		await mkdir(join(this.root, 'scenes'));
		await cp(join(sample, 'scenes/sample-card'), join(this.root, 'scenes/sample-card'), { recursive: true });
		for (const name of ['package.json', 'pnpm-lock.yaml']) await cp(join(sample, name), join(this.root, name));
		await writeFile(join(this.root, '.gitignore'), 'node_modules/\n');
		await putDeck(this.root, DECK, deck(ORIGINAL_TITLE));
		await mkdir(join(this.root, 'notes'));
		await writeFile(join(this.root, ATTACHMENT), Buffer.from([0, 1, 2]));
		await writeFile(join(this.root, NOTES), '원래 개요\n');
		const options = { cwd: this.root, env: this.cliEnv, timeout: 10_000 };
		await exec('git', ['init', '--quiet', '--template=', '-b', 'main'], options);
		await exec('git', ['add', '--all'], options);
		await exec('git', [
			'-c', 'user.name=hub-test', '-c', 'user.email=hub-test@example.invalid', 'commit', '--quiet', '-m', '시험 내용'
		], options);
	}

	/** 같은 내용 저장소와 데이터로 실제 운영 빌드를 다시 띄운다. */
	async start(autosaveMs: number, { bake = false } = {}): Promise<void> {
		await this.stop();
		this.hub = await startHub({
			content: this.root, cacheDir: this.cache,
			env: {
				...gitSettings,
				PATH: this.cliEnv.PATH ?? '', HOME: this.dir, XDG_CONFIG_HOME: join(this.dir, 'config'),
				PLAYWRIGHT_BROWSERS_PATH: dirname(dirname(webkit.executablePath())),
				HUB_DATA_DIR: join(this.dir, 'data'), HUB_TEST_PAGES: '', HUB_CAPTURE_ENGINE: this.engine,
				HUB_TEST_SKIP_BAKE: bake ? '' : '1',
				HUB_AUTOSAVE_MS: String(autosaveMs), pnpm_config_offline: 'true'
			}
		});
	}

	/** 종료한 서버의 출력을 남기고 다음 서버를 띄우기 전에 연결과 감시를 정리한다. */
	async stop(): Promise<void> {
		const hub = this.hub;
		if (!hub) return;
		await hub.close();
		this.log.push({ server: hub.url, pid: hub.pid, output: hub.output() });
		this.hub = undefined;
	}

	/** CLI의 종료 코드와 stdout·stderr를 실제 사용자 진입점에서 읽는다. */
	async command(cwd: string, expectedCode: number, ...args: string[]): Promise<string> {
		const argv = [join(HUB, 'build/hub.js'), '--server', this.url, ...args];
		const result = await exec(process.execPath, argv, { cwd, env: this.cliEnv, timeout: 60_000 })
			.then(({ stdout, stderr }) => ({ code: 0, stdout, stderr }))
			.catch((error: { code?: unknown; stdout?: string; stderr?: string; signal?: string }) => ({
				code: error.code, stdout: error.stdout ?? '', stderr: error.stderr ?? '', signal: error.signal
			}));
		this.log.push({ executable: process.execPath, argv, cwd, ...result });
		expect(result.code, result.stdout + result.stderr + (this.hub?.output() ?? '')).toBe(expectedCode);
		return (result.stdout + result.stderr).trim();
	}

	/** CLI가 출력한 위치에서만 작업 사본을 열고 약속한 형식도 확인한다. */
	async take(name: string): Promise<Experiment> {
		const output = await this.command(this.dir, 0, 'try', name);
		const [, root, url] = /^작업 사본 (.+)\n화면 (.+)$/m.exec(output) ?? [];
		expect(root).toBe(join(this.root + '.workspaces', name));
		expect(url).toBe(this.url + '/w/' + name + '/');
		if (!root || !url) throw new Error(output);
		return { root, url, commit: await this.head(root), output };
	}

	/** Git의 조회만 사용해 작업 사본과 실제 커밋을 독립적으로 대조한다. */
	async observe(root: string, ...args: string[]): Promise<string> {
		const { stdout } = await exec('git', ['-C', root, ...args], { env: this.cliEnv, timeout: 10_000 });
		this.log.push({ executable: 'git', argv: args, cwd: root, code: 0, stdout });
		return stdout;
	}

	/** 실제 Git ref가 가리키는 전체 커밋 ID. */
	async head(root = this.root): Promise<string> {
		return (await this.observe(root, 'rev-parse', 'HEAD')).trim();
	}

	/** 커밋에 작업 트리의 바이트와 Git 인덱스가 일치하는지 확인한다. */
	async cleanAt(root: string, commit: string): Promise<void> {
		expect(await this.head(root)).toBe(commit);
		expect(await this.observe(root, 'status', '--porcelain')).toBe('');
	}

	/** CLI가 내준 PNG를 시험 산출물로 보존하고 원본 바이트를 돌려준다. */
	async keepShot(output: string, commit: string): Promise<Buffer> {
		const [header, file] = output.split('\n');
		expect(header).toBe('촬영 ' + commit);
		expect(file).toMatch(/\.png$/);
		if (!file) throw new Error(output);
		expect(dirname(resolve(file))).toBe(join(this.cache, 'exports'));
		const png = await readFile(file);
		await writeFile(this.info.outputPath('cli-shot.png'), png);
		return png;
	}

	/** 실패한 실행에도 명령·결과와 서버 출력을 보존한다. */
	async saveLog(): Promise<void> {
		await writeFile(this.info.outputPath('session.jsonl'), this.log.map((line) => JSON.stringify(line)).join('\n') + '\n');
	}
}

export const test = base.extend<{ site: WorkingCopySite }>({
	site: async ({ browserName }, use, info) => {
		const tmp = await tempDir('ph-working-copy-');
		const site = new WorkingCopySite(tmp.dir, info, browserName === 'webkit' ? 'webkit' : 'chromium');
		const origin = process.env.ORIGIN;
		// adapter-node가 이 시험 서버의 동적 포트를 요청에서 읽게 한다.
		delete process.env.ORIGIN;
		try {
			await site.seed();
			await use(site);
		} finally {
			if (origin !== undefined) process.env.ORIGIN = origin;
			await cleanAll([() => site.stop(), () => site.saveLog(), tmp.cleanup]);
		}
	}
});
