/** 같은 로컬 원격을 보는 두 허브의 내용·Git·캐시·출력은 각각 독립적이다. */
import { execFile } from 'node:child_process';
import { cp, mkdir, writeFile } from 'node:fs/promises';
import { devNull } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { expect, test as base } from '@playwright/test';
import { webkit } from 'playwright';
import { HUB, tempDir } from './build.ts';
import { cleanAll } from './clean-all.ts';
import { startHub, type Hub } from './hub.ts';

const run = promisify(execFile);
const gitConfig = {
	GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: '1', GIT_ALLOW_PROTOCOL: 'file',
	GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0'
};

/** 작업자가 편집할 폴더와 실행할 CLI는 서버가 돌려준 경로와 주소로 확인한다. */
export class Device {
	readonly root: string;
	readonly data: string;
	private hub?: Hub;
	private readonly env: Record<string, string>;

	constructor(readonly home: string, private readonly log: object[], engine: string) {
		this.root = join(home, 'content');
		this.data = join(home, 'data');
		this.env = {
			...gitConfig, HOME: home, XDG_CONFIG_HOME: join(home, 'config'),
			PATH: dirname(process.execPath) + delimiter + (process.env.PATH ?? ''),
			PLAYWRIGHT_BROWSERS_PATH: dirname(dirname(webkit.executablePath())),
			HUB_CAPTURE_ENGINE: engine, pnpm_config_offline: 'true'
		};
	}

	/** 기기별 동적 포트로만 요청한다. */
	get url() {
		if (!this.hub) throw new Error('기기에서 허브를 시작하지 않았습니다.');
		return this.hub.url;
	}

	/**
	 * 시험 공용 서버 도우미의 굽기 생략을 해제한다. 두 기기 모두 실제 감시와 판정을 거친다.
	 * store를 주지 않으면 원격 이름만 정한 허브처럼 매체도 Git 원격으로 주고받는다.
	 */
	async start(store = '') {
		this.hub = await startHub({
			content: this.root, cacheDir: join(this.home, 'cache'),
			env: {
				...this.env, HUB_DATA_DIR: this.data, HUB_TEST_SKIP_BAKE: '', HUB_TEST_PAGES: '',
				HUB_SYNC_REMOTE: 'origin', HUB_MEDIA_STORE: store, HUB_SYNC_INTERVAL_MS: '',
				HUB_SYNC_QUIET_MS: '', HUB_AUTOSAVE_MS: '', BODY_SIZE_LIMIT: '2105344'
			}
		});
	}

	/** 실패한 회차에도 서버의 진단과 CLI 원문을 함께 남긴다. */
	async close() {
		if (!this.hub) return;
		await this.hub.close();
		this.log.push({ server: this.url, output: this.hub.output() });
	}

	/** 기존 작업자의 저장소·인덱스·훅 설정을 명령에 물리지 않는다. */
	private async execute(cwd: string, file: string, args: string[], expected: number) {
		const inherited = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
		const result = await run(file, args, { cwd, env: { ...inherited, ...this.env }, timeout: 60_000 })
			.then(({ stdout, stderr }) => ({ code: 0, stdout, stderr }))
			.catch((error: { code?: unknown; stdout?: string; stderr?: string; message: string }) => ({
				code: error.code, stdout: error.stdout ?? '', stderr: error.stderr ?? error.message
			}));
		this.log.push({ cwd, file, args, ...result });
		expect(result.code, [file, ...args, result.stdout, result.stderr, this.hub?.output()].join('\n')).toBe(expected);
		return result;
	}

	/** 시험이 만든 임시 저장소의 Git 조회와 초기화 전용이다. */
	async git(root: string, ...args: string[]) {
		return (await this.execute(root, 'git', args, 0)).stdout.trim();
	}

	/** 브랜치 이름 대신 작업 사본과 원격의 실제 커밋 id를 비교한다. */
	head(root = this.root) {
		return this.git(root, 'rev-parse', 'HEAD');
	}

	/** 빌드된 CLI의 종료 코드와 사용자에게 나온 응답을 함께 본다. */
	async cli(cwd: string, code: number, ...args: string[]) {
		const result = await this.execute(cwd, process.execPath, [join(HUB, 'build/hub.js'), '--server', this.url, ...args], code);
		return (code === 0 ? result.stdout : result.stderr).trim();
	}

	/** 관리 작업 사본은 명령으로만 만든다. */
	async take(name: string) {
		const output = await this.cli(this.home, 0, 'try', name);
		const root = join(this.root + '.workspaces', name);
		expect(output).toContain(`작업 사본 ${root}\n화면 ${this.url}/w/${name}/`);
		return root;
	}
}

type Pair = { a: Device; b: Device; remote: string; store: string; initial: string };

/** 합성 원격에는 의존성 명세만 올린다. 예제 덱·매체나 다른 체크아웃의 객체는 복사하지 않는다. */
async function prepare(a: Device, b: Device, dir: string) {
	const remote = join(dir, 'remote.git');
	const store = join(dir, 'media-store');
	await mkdir(store);
	await mkdir(a.root, { recursive: true });
	await mkdir(b.home);
	for (const name of ['package.json', 'pnpm-lock.yaml']) {
		await cp(join(HUB, 'examples/content', name), join(a.root, name));
	}
	await writeFile(join(a.root, '.gitignore'), 'node_modules/\n');
	await a.git(dir, 'init', '--bare', '--template=', '-b', 'main', remote);
	await a.git(a.root, 'init', '--template=', '-b', 'main');
	await a.git(a.root, 'add', '--all');
	await a.git(a.root, '-c', 'user.name=hub-test', '-c', 'user.email=hub-test@example.invalid', 'commit', '-m', '빈 내용');
	await a.git(a.root, 'remote', 'add', 'origin', remote);
	await a.git(a.root, 'push', 'origin', 'main');
	await b.git(b.home, 'clone', '--no-local', '--template=', remote, b.root);
	for (const site of [a, b]) {
		expect(await site.git(site.root, 'rev-parse', '--path-format=absolute', '--git-common-dir')).toBe(join(site.root, '.git'));
	}
	return { a, b, remote, store, initial: await b.head() };
}

export const test = base.extend<{ pair: Pair }>({
	pair: async ({ browserName }, use, info) => {
		const tmp = await tempDir('ph-synced-deck-');
		const log: object[] = [];
		const a = new Device(join(tmp.dir, 'a'), log, browserName);
		const b = new Device(join(tmp.dir, 'b'), log, browserName);
		// adapter-node가 각 동적 포트를 요청에서 읽는다.
		const origin = process.env.ORIGIN;
		delete process.env.ORIGIN;
		try {
			await use(await prepare(a, b, tmp.dir));
		} finally {
			if (origin !== undefined) process.env.ORIGIN = origin;
			await cleanAll([
				() => b.close(), () => a.close(),
				() => writeFile(info.outputPath('commands.jsonl'), log.map((item) => JSON.stringify(item)).join('\n') + '\n'),
				tmp.cleanup
			]);
		}
	}
});
