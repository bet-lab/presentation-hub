// Handbook 「스킬 검사」. skills/ 의 글과 예제가 구현과 어긋나지 않는지, 내용 폴더에 허브의 것을 잇는
// content:link 와 그 폴더에서 도는 .hub/check 가 약속대로 움직이는지 본다. 시험이 만드는 것은 모두 리포 밖 임시 폴더에 둔다.
import { spawn } from 'node:child_process';
import { cp, lstat, mkdir, readdir, readFile, readlink, realpath, stat, symlink, writeFile } from 'node:fs/promises';
import { delimiter, dirname, join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { formatDeck, openDeck } from '../../src/slices/deck-catalog/index.server.ts';
import { scanScenes } from '../../src/slices/scene-catalog/index.server.ts';
import { buildGeneration, sceneMetasOf } from '../../src/slices/stage-build/index.server.ts';
import { expandDeck, type JsonValue } from '../../src/slices/timeline/index.ts';
import { HUB, listFiles, quietLog, tempDir } from '../helpers/build.ts';
import { HUB_THEME_CONTRACT } from '../helpers/theme.ts';
import { copyFixtureContent, type FixtureContent } from '../helpers/content.ts';

const SKILLS = join(HUB, 'skills');
const CHECK_JS = join(HUB, 'build', 'content-check.js');

/** skills/ 아래 글 파일과 그 내용. 없는 폴더는 빈 목록이다 */
const skillTexts = async (): Promise<{ file: string; text: string }[]> => {
	const files = (await listFiles(SKILLS)).filter((f) => /\.(?:md|ts|svelte|json|css)$/.test(f));
	return Promise.all(files.map(async (file) => ({ file, text: await readFile(join(SKILLS, file), 'utf8') })));
};

/** skills/ 의 글에 든 ```json 블록 가운데 compilerOptions 가 있는 것(내용 폴더의 tsconfig.json) */
const skillTsconfigs = async (): Promise<unknown[]> => {
	const texts = await skillTexts();
	const blocks = texts.flatMap(({ text }) => [...text.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => m[1] ?? ''));
	return blocks.flatMap((block) => {
		try {
			const parsed: unknown = JSON.parse(block);
			return typeof parsed === 'object' && parsed !== null && 'compilerOptions' in parsed ? [parsed] : [];
		} catch {
			return [];
		}
	});
};

/** SKILL.md 가 있는 skills/<스킬>/ 의 이름. 이름 차례다 */
const hubSkills = async (): Promise<string[]> => {
	const names = (await readdir(SKILLS)).sort();
	const found: string[] = [];
	for (const name of names) {
		if ((await stat(join(SKILLS, name, 'SKILL.md')).catch(() => null))?.isFile() === true) found.push(name);
	}
	return found;
};

/** 내용 폴더에서 에이전트가 스킬을 찾는 두 자리 */
const SKILL_HOMES = ['.agents/skills', '.claude/skills'] as const;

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
					HUB_THEME_CONTRACT,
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

	it('authoring-decks 스킬의 예제 덱이 deck-catalog 의 검사를 경고 없이 통과하고 안정된 꼴로 적혀 있으며, timeline 이 글의 표대로 편다', async () => {
		// 스킬 글의 ```json 블록 가운데 segments 가 있는 것이 예제 덱이다. 그 덱의 장면은 허브의 장면과 스킬의 examples/scenes/ 다
		const text = await readFile(join(SKILLS, 'authoring-decks', 'SKILL.md'), 'utf8');
		const decks = [...text.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => m[1] ?? '').filter((b) => b.includes('"segments"'));
		expect(decks.length).toBe(1);
		// 「예제 덱」의 표: 정지 자리마다 진행도와 기준 시각(초)
		const table = /\| 정지 자리 \| 구간 \| 진행도 \| 기준 시각\(초\) \|\n\| [-| ]+\|\n((?:\|.*\|\n)+)/.exec(text)?.[1] ?? '';
		const rows = table
			.trim()
			.split('\n')
			.map((row) => row.split('|').map((cell) => cell.trim()))
			.map((cells) => [Number(cells[3]), Number(cells[4])]);
		expect(rows.length).toBeGreaterThan(0);
		const tmp = await tempDir('ph-skill-decks-');
		try {
			const root = join(tmp.dir, 'content');
			await cp(join(SKILLS, 'authoring-decks', 'examples'), root, { recursive: true });
			for (const name of ['package.json', 'pnpm-lock.yaml']) await cp(join(HUB, 'examples', 'content', name), join(root, name));
			const built = await buildGeneration({ hubRoot: HUB, contentRoot: root, cacheDir: join(tmp.dir, 'cache') }, scanScenes, HUB_THEME_CONTRACT, quietLog);
			if (!built.ok) throw new Error(`예제 장면의 빌드가 거절됐다: ${JSON.stringify(built.errors, null, 2)}`);
			const scenes = sceneMetasOf({
				generation: { dir: built.dir, manifest: built.manifest, themeErrors: built.themeErrors },
				lastBuild: null
			});
			for (const block of decks) {
				const id: unknown = JSON.parse(block).id;
				expect(typeof id).toBe('string');
				await mkdir(join(root, 'decks', String(id)), { recursive: true });
				await writeFile(join(root, 'decks', String(id), 'deck.json'), block);
				const opened = await openDeck({ contentRoot: root, id: String(id), scenes });
				expect(opened, String(id)).toMatchObject({ ok: true, warnings: [] });
				if (opened.ok) expect(formatDeck(opened.deck), String(id)).toBe(block);
				const sent: JsonValue = JSON.parse(block);
				const timeline = expandDeck(sent, scenes);
				if ('errors' in timeline) throw new Error(`timeline 이 예제 덱을 펴지 못했다: ${JSON.stringify(timeline.errors)}`);
				expect(timeline.stops.map((s) => [s.progress, s.at]), String(id)).toEqual(rows);
				// 뒷부분은 앞부분을 이어 가고, 경고가 없다
				expect(timeline.segments.map((s) => [s.continueFrom, s.warnings]), String(id)).toEqual([
					[null, []],
					[null, []],
					[null, []],
					[1, []]
				]);
				// 글의 「이동 시간」대로 enter 가 없는 구간(자르기)은 0ms, dur 를 적지 않은 전환은 500ms 로 들어온다
				expect(timeline.segments.map((s) => [s.enter.kind, s.enter.dur]), String(id)).toEqual([
					['cut', 0],
					['fade', 400],
					['crossfade', 500],
					['continue', 500]
				]);
			}
		} finally {
			await tmp.cleanup();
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

	it('스킬의 name 은 내용 폴더에 걸리는 폴더 이름(presentation-hub-<스킬>)과 같다', async () => {
		// Agent Skills 규격은 name 이 그 스킬의 폴더 이름과 같기를 요구한다. 내용 폴더에서 보이는 폴더는 링크의 이름이다
		const skills = await hubSkills();
		expect(skills.length).toBeGreaterThan(0);
		for (const skill of skills) {
			const text = await readFile(join(SKILLS, skill, 'SKILL.md'), 'utf8');
			const name = /^---\n(?:.*\n)*?name: *(\S+) *\n(?:.*\n)*?---\n/.exec(text)?.[1];
			expect(name, skill).toBe(`presentation-hub-${skill}`);
		}
	});

	it('스킬이 적은 내용 폴더의 tsconfig.json 이 시험용 내용의 것과 같다', async () => {
		const tsconfigs = await skillTsconfigs();
		expect(tsconfigs).toHaveLength(1);
		const fixture: unknown = JSON.parse(await readFile(join(HUB, 'tests/fixtures/content/tsconfig.json'), 'utf8'));
		expect(tsconfigs[0]).toEqual(fixture);
	});
});

describe('content:link', () => {
	it('content:link 는 SKILL.md 가 있는 skills/<스킬>/ 마다 두 스킬 자리에 presentation-hub-<스킬> 링크를 걸고, .hub/ 에도 건다', async () => {
		const tmp = await tempDir('ph-link-');
		try {
			const root = join(tmp.dir, 'content');
			await mkdir(root);
			const linked = await contentLink(root);
			expect(linked.code, linked.output).toBe(0);
			const skills = await hubSkills();
			expect(skills).toContain('authoring-scenes');
			const skillMd = await readFile(join(SKILLS, 'authoring-scenes', 'SKILL.md'), 'utf8');
			for (const home of SKILL_HOMES) {
				// 스킬 자리에는 스킬마다 링크 하나뿐이다. skills/ 자체로 가는 presentation-hub 링크는 없다
				expect((await readdir(join(root, home))).sort(), home).toEqual(skills.map((skill) => `presentation-hub-${skill}`));
				for (const skill of skills) await expectLink(join(root, home, `presentation-hub-${skill}`), join(SKILLS, skill));
				expect(await lstat(join(root, home, 'presentation-hub')).catch(() => null), home).toBeNull();
				// 에이전트가 스킬을 찾는 자리(<스킬 자리>/<이름>/SKILL.md)에서 링크를 거쳐 스킬 글이 읽힌다
				expect(await readFile(join(root, home, 'presentation-hub-authoring-scenes', 'SKILL.md'), 'utf8'), home).toBe(skillMd);
			}
			await expectLink(join(root, '.hub/scene-kit'), join(HUB, 'node_modules/@presentation-hub/scene-kit'));
			await expectLink(join(root, '.hub/svelte'), join(HUB, 'node_modules/svelte'));
			await expectLink(join(root, '.hub/check'), CHECK_JS);
		} finally {
			await tmp.cleanup();
		}
	});

	it('content:link 는 이미 있는 링크를 다시 걸고, 링크가 아닌 것이 있으면 아무것도 바꾸지 않고 실패한다', async () => {
		const tmp = await tempDir('ph-relink-');
		try {
			// 다른 곳을 가리키는 링크는 허브의 것으로 다시 건다. 두 번 걸어도 된다
			const root = join(tmp.dir, 'content');
			await mkdir(join(root, '.hub'), { recursive: true });
			await mkdir(join(root, '.claude/skills'), { recursive: true });
			await symlink(tmp.dir, join(root, '.hub', 'svelte'));
			await symlink(tmp.dir, join(root, '.claude/skills/presentation-hub-authoring-scenes'));
			for (const round of [1, 2]) {
				const linked = await contentLink(root);
				expect(linked.code, `${round}: ${linked.output}`).toBe(0);
				await expectLink(join(root, '.hub/svelte'), join(HUB, 'node_modules/svelte'));
				await expectLink(join(root, '.hub/check'), CHECK_JS);
				await expectLink(join(root, '.claude/skills/presentation-hub-authoring-scenes'), join(SKILLS, 'authoring-scenes'));
			}

			// 스킬 링크를 걸 자리에 폴더가 있으면 아무 링크도 걸지 않고, 지울 옛 링크도 그대로 두고 실패한다
			const other = join(tmp.dir, 'other');
			const home = join(other, '.claude/skills');
			const taken = join(home, 'presentation-hub-authoring-scenes');
			await mkdir(taken, { recursive: true });
			await writeFile(join(taken, 'mine.md'), '내 것\n');
			await symlink(join(SKILLS, 'gone'), join(home, 'presentation-hub-gone'));
			const refused = await contentLink(other);
			expect(refused.code, refused.output).not.toBe(0);
			expect(refused.output).toContain('.claude/skills/presentation-hub-authoring-scenes');
			expect((await lstat(taken)).isDirectory()).toBe(true);
			expect(await readFile(join(taken, 'mine.md'), 'utf8')).toBe('내 것\n');
			expect((await readdir(home)).sort()).toEqual(['presentation-hub-authoring-scenes', 'presentation-hub-gone']);
			expect((await lstat(join(home, 'presentation-hub-gone'))).isSymbolicLink()).toBe(true);
			for (const absent of ['.agents', '.hub']) {
				expect(await lstat(join(other, absent)).catch(() => null), absent).toBeNull();
			}
		} finally {
			await tmp.cleanup();
		}
	});

	it('content:link 는 허브의 skills/ 안의 없어진 것을 가리키는 presentation-hub-* 링크만 지운다', async () => {
		const tmp = await tempDir('ph-stale-');
		try {
			const root = join(tmp.dir, 'content');
			const gone = join(SKILLS, 'gone');
			for (const home of SKILL_HOMES) {
				await mkdir(join(root, home), { recursive: true });
				await symlink(gone, join(root, home, 'presentation-hub-gone'));
			}
			const claude = join(root, '.claude/skills');
			// 상대 경로로 적은 링크도 링크가 놓인 폴더 기준으로 풀어 본다
			await symlink(relative(claude, join(SKILLS, 'gone-too')), join(claude, 'presentation-hub-gone-too'));
			// 남길 것: 허브 밖을 가리키는 끊긴 링크, 아직 있는 허브 스킬로 가는 링크, 링크가 아닌 폴더, 이름이 다른 링크
			const elsewhere = join(tmp.dir, 'missing');
			await symlink(elsewhere, join(claude, 'presentation-hub-elsewhere'));
			await symlink(join(SKILLS, 'authoring-scenes'), join(claude, 'presentation-hub-alias'));
			await mkdir(join(claude, 'presentation-hub-notes'));
			await writeFile(join(claude, 'presentation-hub-notes', 'SKILL.md'), '내 것\n');
			await symlink(gone, join(claude, 'my-gone'));

			const linked = await contentLink(root);
			expect(linked.code, linked.output).toBe(0);
			for (const home of SKILL_HOMES) {
				expect(await lstat(join(root, home, 'presentation-hub-gone')).catch(() => null), home).toBeNull();
			}
			expect(await lstat(join(claude, 'presentation-hub-gone-too')).catch(() => null)).toBeNull();
			expect(await readlink(join(claude, 'presentation-hub-elsewhere'))).toBe(elsewhere);
			await expectLink(join(claude, 'presentation-hub-alias'), join(SKILLS, 'authoring-scenes'));
			expect(await readFile(join(claude, 'presentation-hub-notes', 'SKILL.md'), 'utf8')).toBe('내 것\n');
			expect(await readlink(join(claude, 'my-gone'))).toBe(gone);
			await expectLink(join(claude, 'presentation-hub-authoring-scenes'), join(SKILLS, 'authoring-scenes'));
		} finally {
			await tmp.cleanup();
		}
	});

	it('두 스킬 자리가 한 폴더를 함께 쓰면(.claude/skills 가 .agents/skills 로 가는 링크) 옛 링크를 한 번만 지우고 첫 실행에 통과한다', async () => {
		const tmp = await tempDir('ph-shared-');
		try {
			const root = join(tmp.dir, 'content');
			await mkdir(join(root, '.agents/skills'), { recursive: true });
			await mkdir(join(root, '.claude'), { recursive: true });
			await symlink('../.agents/skills', join(root, '.claude/skills'));
			await symlink(join(SKILLS, 'gone'), join(root, '.agents/skills', 'presentation-hub-gone'));

			const linked = await contentLink(root);
			expect(linked.code, linked.output).toBe(0);
			expect(await lstat(join(root, '.agents/skills', 'presentation-hub-gone')).catch(() => null)).toBeNull();
			await expectLink(join(root, '.agents/skills', 'presentation-hub-authoring-scenes'), join(SKILLS, 'authoring-scenes'));
			await expectLink(join(root, '.hub/check'), CHECK_JS);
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

	it('장면 파일이 아직 없는 새 내용 폴더에서도 .hub/check 가 두 결과를 내고 통과한다', async () => {
		const tmp = await tempDir('ph-empty-');
		try {
			// 의존성 없는 package.json 과 잠금 파일, 스킬의 tsconfig.json, 비어 있는 scenes/ 만 있다
			const root = join(tmp.dir, 'content');
			await mkdir(join(root, 'scenes'), { recursive: true });
			await writeFile(join(root, 'scenes', '.gitkeep'), '');
			for (const name of ['package.json', 'pnpm-lock.yaml']) await cp(join(HUB, 'examples/content', name), join(root, name));
			const [tsconfig] = await skillTsconfigs();
			expect(tsconfig).toBeDefined();
			await writeFile(join(root, 'tsconfig.json'), `${JSON.stringify(tsconfig, null, '\t')}\n`);
			const linked = await contentLink(root);
			expect(linked.code, linked.output).toBe(0);

			const checked = await hubCheck(root);
			expect(checked.code, checked.output).toBe(0);
			expect(checked.output).toMatch(/빌드 검사: 통과\(허브의 장면까지 \d+개\)/);
			expect(checked.output).toContain('타입 검사: 검사할 장면 파일이 없다');
			expect(checked.output).toContain('.hub/check: 통과');
		} finally {
			await tmp.cleanup();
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

	it('스킬대로 장면 폴더의 작은 자산(SVG·PNG·글꼴)을 import 하면 .hub/check 의 빌드와 타입 검사가 함께 통과한다', async () => {
		const content = await linkedFixture();
		try {
			const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8"/></svg>\n';
			await writeFile(join(content.root, 'scenes/sample-card/icon.svg'), svg);
			await cp(join(HUB, 'tests/fixtures/media/dot.png'), join(content.root, 'scenes/raw-canvas/badge.png'));
			// 글꼴은 타입 검사만 본다. 빌드는 import 한 파일을 산출물로 옮길 뿐이라 내용은 아무 바이트여도 된다
			await writeFile(join(content.root, 'scenes/raw-canvas/face.woff2'), 'wOF2');
			await editScene(content.root, 'sample-card/Scene.svelte', (text) =>
				text.replace("\tlet { props", "\timport icon from './icon.svg';\n\n\tlet { props").replace('<h2>{title}</h2>', '<h2>{title}</h2>\n\t<img src={icon} alt="" />')
			);
			await editScene(content.root, 'raw-canvas/mount.ts', (text) =>
				text.replace("type Props =", "import badge from './badge.png';\nimport face from './face.woff2';\n\nconst BADGE: string = badge;\nconst FACE: string = face;\n\ntype Props =").replace('target.append(canvas);', 'target.append(canvas);\n\timage.dataset.badge = BADGE;\n\timage.dataset.face = FACE;')
			);
			const checked = await hubCheck(content.root);
			expect(checked.code, checked.output).toBe(0);
			expect(checked.output).toContain('.hub/check: 통과');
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
