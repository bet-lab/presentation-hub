// Handbook 「스킬 검사」. skills/ 의 글과 예제가 구현과 어긋나지 않는지, 내용 폴더에 허브의 것을 잇는
// content:link 와 그 폴더에서 도는 .hub/check 가 약속대로 움직이는지 본다. 시험이 만드는 것은 모두 리포 밖 임시 폴더에 둔다.
import { spawn } from 'node:child_process';
import { cp, lstat, mkdir, readdir, readFile, realpath, stat, symlink, writeFile } from 'node:fs/promises';
import { delimiter, dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scanScenes } from '../../src/slices/scene-catalog/index.server.ts';
import { buildGeneration } from '../../src/slices/stage-build/index.server.ts';
import { HUB, listFiles, quietLog, tempDir } from '../helpers/build.ts';
import { copyFixtureContent, type FixtureContent } from '../helpers/content.ts';

const SKILLS = join(HUB, 'skills');
const CHECK_JS = join(HUB, 'build', 'content-check.js');

/** skills/ 아래 글 파일과 그 내용. 없는 폴더는 빈 목록이다 */
const skillTexts = async (): Promise<{ file: string; text: string }[]> => {
	const files = (await listFiles(SKILLS)).filter((f) => /\.(?:md|ts|svelte|json|css)$/.test(f));
	return Promise.all(files.map(async (file) => ({ file, text: await readFile(join(SKILLS, file), 'utf8') })));
};

type Run = { code: number | null; output: string };

/** 명령 하나를 돌려 종료 코드와 표준 출력·오류를 합친 글을 받는다. 이 시험을 돌리는 Node 를 PATH 맨 앞에 둔다 */
const run = (command: string, args: string[], cwd: string): Promise<Run> =>
	new Promise((resolve, reject) => {
		const child = spawn(command, args, {
			cwd,
			env: { ...process.env, PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ''}` },
			stdio: ['ignore', 'pipe', 'pipe']
		});
		let output = '';
		const keep = (chunk: Buffer): void => {
			output += chunk.toString('utf8');
		};
		child.stdout.on('data', keep);
		child.stderr.on('data', keep);
		child.on('error', reject);
		child.on('close', (code) => resolve({ code, output }));
	});

/** 허브 폴더에서 `pnpm content:link <내용 폴더>` 를 돌린다 */
const contentLink = (dir: string): Promise<Run> => run('pnpm', ['--silent', 'content:link', dir], HUB);

/** 내용 폴더에서 node 를 앞에 붙이지 않고 .hub/check 를 바로 돌린다 */
const hubCheck = (root: string): Promise<Run> => run('./.hub/check', [], root);

/** 링크를 푼 실제 경로가 같은지 견준다. 링크 자체인지도 본다 */
const expectLink = async (at: string, target: string): Promise<void> => {
	expect((await lstat(at)).isSymbolicLink(), at).toBe(true);
	expect(await realpath(at)).toBe(await realpath(target));
};

/** 시험용 내용을 리포 밖으로 복사하고 content:link 를 건다. 링크가 실패하면 복사본을 지우고 던진다 */
const linkedFixture = async (): Promise<FixtureContent> => {
	const content = await copyFixtureContent();
	try {
		const linked = await contentLink(content.root);
		if (linked.code !== 0) throw new Error(`content:link 가 실패했다(종료 코드 ${linked.code}).\n${linked.output}`);
	} catch (error) {
		await content.cleanup();
		throw error;
	}
	return content;
};

/** 복사본의 장면 파일 하나를 고친다 */
const editScene = async (root: string, file: string, edit: (text: string) => string): Promise<void> => {
	const path = join(root, 'scenes', file);
	const before = await readFile(path, 'utf8');
	const after = edit(before);
	expect(after).not.toBe(before);
	await writeFile(path, after);
};

describe('스킬의 글과 예제', () => {
	it('skills/ 의 글이 말하는 pnpm 명령이 모두 package.json 에 있다', async () => {
		const texts = await skillTexts();
		expect(texts.length).toBeGreaterThan(0);
		const pkg: unknown = JSON.parse(await readFile(join(HUB, 'package.json'), 'utf8'));
		const scripts =
			typeof pkg === 'object' && pkg !== null && 'scripts' in pkg && typeof pkg.scripts === 'object' && pkg.scripts !== null
				? Object.keys(pkg.scripts)
				: [];
		// 내용 폴더에서 의존성을 다루는 pnpm 자체의 명령. 허브의 스크립트가 아니다
		const builtins = ['add', 'install', 'remove'];
		const missing = texts.flatMap(({ file, text }) =>
			[...text.matchAll(/\bpnpm\s+(?:run\s+)?([a-z][\w:-]*)/g)]
				.map((m) => m[1] ?? '')
				.filter((name) => !scripts.includes(name) && !builtins.includes(name))
				.map((name) => `${file}: pnpm ${name}`)
		);
		expect(missing).toEqual([]);
	});

	it('skills/*/examples/scenes/ 의 장면이 빌더를 통과한다', async () => {
		const skills = (await readdir(SKILLS, { withFileTypes: true })).filter((e) => e.isDirectory());
		const withExamples: string[] = [];
		for (const skill of skills) {
			const scenes = join(SKILLS, skill.name, 'examples', 'scenes');
			if ((await stat(scenes).catch(() => null))?.isDirectory() === true) withExamples.push(skill.name);
		}
		expect(withExamples.length).toBeGreaterThan(0);
		for (const skill of withExamples) {
			const tmp = await tempDir('ph-skill-');
			try {
				// 예제 폴더를 내용 뿌리로 쓴다. 제 package.json 이 없으면 기본 예제 내용의 것(의존성 없음)을 둔다
				const root = join(tmp.dir, 'content');
				await cp(join(SKILLS, skill, 'examples'), root, { recursive: true });
				for (const name of ['package.json', 'pnpm-lock.yaml']) {
					if ((await stat(join(root, name)).catch(() => null)) === null) {
						await cp(join(HUB, 'examples', 'content', name), join(root, name));
					}
				}
				const result = await buildGeneration(
					{ hubRoot: HUB, contentRoot: root, cacheDir: join(tmp.dir, 'cache') },
					scanScenes,
					quietLog
				);
				expect(result, `${skill}: ${JSON.stringify(result.ok ? null : result.errors, null, 2)}`).toMatchObject({ ok: true });
				const scenes = (await readdir(join(root, 'scenes'), { withFileTypes: true })).filter((e) => e.isDirectory());
				const built = result.ok ? Object.keys(result.manifest.scenes) : [];
				for (const scene of scenes) expect(built, skill).toContain(scene.name);
			} finally {
				await tmp.cleanup();
			}
		}
	});

	it('skills/ 에 git 명령과 기기의 절대 경로가 없다', async () => {
		const texts = await skillTexts();
		expect(texts.length).toBeGreaterThan(0);
		// git 뒤에 빈칸과 하위 명령이나 선택지가 오는 꼴. 한국어 조사가 붙은 낱말(git이)과 .gitignore 는 명령이 아니다
		const gitCommand = /(?:^|[^\w.-])git\s+(?:-{1,2}[A-Za-z]|[a-z])/m;
		// 홈·임시·시스템 폴더로 시작하는 유닉스 경로, ~/ 로 시작하는 경로, 드라이브 문자로 시작하는 윈도 경로
		const machinePath =
			/(?:^|[\s`'"(=:])(?:~\/|\/(?:Users|home|private|tmp|var|Volumes|mnt|opt|root|srv|etc|usr|Library)\/|[A-Za-z]:\\)/m;
		const found = texts.flatMap(({ file, text }) => [
			...(gitCommand.test(text) ? [`${file}: git 명령 ${gitCommand.exec(text)?.[0].trim()}`] : []),
			...(machinePath.test(text) ? [`${file}: 기기 경로 ${machinePath.exec(text)?.[0].trim()}`] : [])
		]);
		expect(found).toEqual([]);
	});

	it('스킬이 적은 내용 폴더의 tsconfig.json 이 시험용 내용의 것과 같다', async () => {
		const texts = await skillTexts();
		const blocks = texts.flatMap(({ text }) => [...text.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => m[1] ?? ''));
		const tsconfigs = blocks.flatMap((block) => {
			try {
				const parsed: unknown = JSON.parse(block);
				return typeof parsed === 'object' && parsed !== null && 'compilerOptions' in parsed ? [parsed] : [];
			} catch {
				return [];
			}
		});
		expect(tsconfigs).toHaveLength(1);
		const fixture: unknown = JSON.parse(await readFile(join(HUB, 'tests/fixtures/content/tsconfig.json'), 'utf8'));
		expect(tsconfigs[0]).toEqual(fixture);
	});
});

describe('content:link', () => {
	it('content:link 는 .agents/skills/presentation-hub, .claude/skills/presentation-hub, .hub/ 에 링크를 건다', async () => {
		const tmp = await tempDir('ph-link-');
		try {
			const root = join(tmp.dir, 'content');
			await mkdir(root);
			const linked = await contentLink(root);
			expect(linked.code, linked.output).toBe(0);
			await expectLink(join(root, '.agents/skills/presentation-hub'), SKILLS);
			await expectLink(join(root, '.claude/skills/presentation-hub'), SKILLS);
			await expectLink(join(root, '.hub/scene-kit'), join(HUB, 'node_modules/@presentation-hub/scene-kit'));
			await expectLink(join(root, '.hub/svelte'), join(HUB, 'node_modules/svelte'));
			await expectLink(join(root, '.hub/check'), CHECK_JS);
			// 링크를 따라가면 스킬 글이 보인다
			await stat(join(root, '.claude/skills/presentation-hub/authoring-scenes/SKILL.md'));
		} finally {
			await tmp.cleanup();
		}
	});

	it('content:link 는 이미 있는 링크를 다시 걸고, 링크가 아닌 것이 있으면 건드리지 않고 실패한다', async () => {
		const tmp = await tempDir('ph-relink-');
		try {
			// 다른 곳을 가리키는 링크는 허브의 것으로 다시 건다. 두 번 걸어도 된다
			const root = join(tmp.dir, 'content');
			await mkdir(join(root, '.hub'), { recursive: true });
			await symlink(tmp.dir, join(root, '.hub', 'svelte'));
			for (const round of [1, 2]) {
				const linked = await contentLink(root);
				expect(linked.code, `${round}: ${linked.output}`).toBe(0);
				await expectLink(join(root, '.hub/svelte'), join(HUB, 'node_modules/svelte'));
				await expectLink(join(root, '.hub/check'), CHECK_JS);
			}

			// 링크를 걸 자리에 폴더가 있으면 아무 링크도 걸지 않고 실패한다
			const other = join(tmp.dir, 'other');
			const taken = join(other, '.claude/skills/presentation-hub');
			await mkdir(taken, { recursive: true });
			await writeFile(join(taken, 'mine.md'), '내 것\n');
			const refused = await contentLink(other);
			expect(refused.code).not.toBe(0);
			expect(refused.output).toContain('.claude/skills/presentation-hub');
			expect((await lstat(taken)).isDirectory()).toBe(true);
			expect(await readFile(join(taken, 'mine.md'), 'utf8')).toBe('내 것\n');
			for (const absent of ['.agents', '.hub']) {
				expect(await lstat(join(other, absent)).catch(() => null), absent).toBeNull();
			}
		} finally {
			await tmp.cleanup();
		}
	});
});

describe('.hub/check', () => {
	it('content:link 를 한 시험용 내용에서 .hub/check 가 통과한다', async () => {
		// lerp-card 는 내용 폴더만의 패키지(d3-interpolate)와 scene-kit 을 함께 import 한다
		const content = await linkedFixture();
		try {
			expect(await readFile(join(content.root, 'scenes/lerp-card/Scene.svelte'), 'utf8')).toContain("from 'd3-interpolate'");
			const checked = await hubCheck(content.root);
			expect(checked.code, checked.output).toBe(0);
		} finally {
			await content.cleanup();
		}
	});

	it('build/content-check.js 가 #!/usr/bin/env node 로 시작하고 실행 권한이 있다', async () => {
		const [first] = (await readFile(CHECK_JS, 'utf8')).split('\n');
		expect(first).toBe('#!/usr/bin/env node');
		expect((await stat(CHECK_JS)).mode & 0o777).toBe(0o755);
	});

	it('바깥 복사본의 장면에만 타입 오류를 심으면 그 폴더에서 돌린 .hub/check 가 실패한다', async () => {
		const content = await linkedFixture();
		try {
			// 빌드는 타입을 보지 않으므로 통과하고, 타입 검사만 걸린다
			await editScene(content.root, 'sample-card/Scene.svelte', (text) =>
				text.replace('const title = ', "const wrong: number = 'x';\n\tconst title = ")
			);
			const checked = await hubCheck(content.root);
			expect(checked.code, checked.output).not.toBe(0);
			expect(checked.output).toContain('sample-card/Scene.svelte');
			expect(checked.output).not.toContain('forbidden-api');
		} finally {
			await content.cleanup();
		}
	});

	it('바깥 복사본의 장면에만 금지 API 를 심으면 .hub/check 가 forbidden-api 로 실패한다', async () => {
		const content = await linkedFixture();
		try {
			await editScene(content.root, 'lerp-card/Scene.svelte', (text) =>
				text.replace('const title = ', 'const jitter = Math.random();\n\tconst title = ')
			);
			const checked = await hubCheck(content.root);
			expect(checked.code, checked.output).not.toBe(0);
			expect(checked.output).toContain('forbidden-api');
		} finally {
			await content.cleanup();
		}
	});
});
