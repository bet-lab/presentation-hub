// Handbook 「스킬 검사」. skills/ 의 글과 예제가 구현과 어긋나지 않는지, 내용 폴더에 허브의 것을 잇는
// content:link 가 약속대로 움직이는지 본다. 시험이 만드는 것은 모두 리포 밖 임시 폴더에 둔다.
// 그 폴더에서 도는 .hub/check 는 장면을 브라우저에 그려 보므로 브라우저 시험(tests/e2e/check-scenes.spec.ts)이 본다.
import { cp, lstat, mkdir, readdir, readFile, readlink, realpath, stat, symlink, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readLibrary, readLibraryFolder, themeApi } from '../../src/apps/library.server.ts';
import { formatDeck } from '../../src/slices/deck-editing/index.server.ts';
import { openDeck } from '../../src/apps/decks.server.ts';
import { readPosition } from '../../src/slices/hub-shell/editor-entry.client.ts';
import { checkReference, formatReference, parseReference } from '../../src/slices/requests/index.ts';
import { scanScenes } from '../../src/slices/scene-catalog/index.server.ts';
import { buildGeneration, sceneMetasOf } from '../../src/slices/stage-build/index.server.ts';
import { expandDeck, type JsonValue } from '../../src/slices/timeline/index.ts';
import { HUB, quietLog, tempDir } from '../helpers/build.ts';
import { contentLink, linkContent, run } from '../helpers/hub-commands.ts';
import { copySkillContent, SKILLS, skillsWithExamples, skillTexts, skillTsconfigs } from '../helpers/skill-content.ts';
import { HUB_THEME_CONTRACT } from '../helpers/theme.ts';

const CHECK_JS = join(HUB, 'build', 'content-check.js');
const MEDIA_ADD_JS = join(HUB, 'build', 'media-add.js');
const PDF_JS = join(HUB, 'build', 'pdf.js');
const BAKE_JS = join(HUB, 'build', 'bake.js');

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

/** 링크를 푼 실제 경로가 같은지 견준다. 링크 자체인지도 본다 */
const expectLink = async (at: string, target: string): Promise<void> => {
	expect((await lstat(at)).isSymbolicLink(), at).toBe(true);
	expect(await realpath(at)).toBe(await realpath(target));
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
			[...text.matchAll(/\bpnpm\s+(?:(?:-C|--dir)\s+"\$HUB"\s+)?(?:run\s+)?([a-z][\w:-]*)/g)]
				.map((m) => m[1] ?? '')
				.filter((name) => !scripts.includes(name) && !builtins.includes(name))
				.map((name) => `${file}: pnpm ${name}`)
		);
		expect(missing).toEqual([]);
	});

	it('요청 응답 스킬과 실제 hub 도움말에 두 범위와 답·상태 입력법이 함께 있다', async () => {
		const text = await readFile(join(SKILLS, 'replying-to-requests', 'SKILL.md'), 'utf8');
		const help = await run(process.execPath, [join(HUB, 'build/hub.js'), '--help'], HUB);
		expect(help.code, help.output).toBe(0);
		for (const phrase of ['request reply', 'request reply --library', '--reply', '--stdin', '--revision', '--replace', '--status', 'doing', 'done', 'open']) {
			expect(text).toContain(phrase);
			expect(help.output).toContain(phrase);
		}
		expect(text).toMatch(/^hub request reply demo [a-f0-9-]{36} --revision "\$revision" --reply '.+'$/m);
		expect(text).toMatch(/^hub request reply --library [a-f0-9-]{36} --revision "\$library_revision" --stdin /m);
	});

	it('스킬이 적은 덱과 요청의 명령이 모두 실제 hub 도움말에 있다', async () => {
		const help = await run(process.execPath, [join(HUB, 'build/hub.js'), '--help'], HUB);
		expect(help.code, help.output).toBe(0);
		const named = (await skillTexts()).flatMap(({ text }) =>
			[...text.matchAll(/\bhub (deck segment [a-z]+|deck take [a-z]+|deck [a-z]+|scenes [a-z]+|request [a-z]+)/g)].map((match) => match[1] ?? '')
		);
		const listed = help.output.replace('deck segment dup|rm', 'deck segment dup | deck segment rm')
			.replace(/^ *hub deck take .*$/gm, (row) => row.replaceAll('use|rm', 'use | rm').replaceAll(' | ', ' | deck take '));
		for (const command of new Set(named)) expect(listed).toContain(command);
		for (const command of [
			'deck segment dup',
			'deck segment rm',
			'deck segment mv',
			'deck segment cp',
			'deck take keep',
			'deck take use',
			'scenes copy',
			'deck history',
			'deck restore',
			'request list',
			'request show'
		]) {
			expect(named).toContain(command);
		}
	});

	it('버전 안내가 바꾼 뒤 덱을 검사하게 하고, 복사한 장면의 이름을 원본 장면에서 짓게 한다', async () => {
		const text = await readFile(join(SKILLS, 'authoring-decks', 'SKILL.md'), 'utf8');
		expect(text).toMatch(/^hub deck take use forum .+\nhub deck check forum$/m);
		const copies = [...text.matchAll(/`hub scenes copy (\S+) (\S+)`/g)].map(([, from, to]) => [from, to]);
		expect(copies).toEqual([['<scene>', '<original>--<variant>'], ['<scene>@<commit>', '<original>--<variant>']]);
		for (const phrase of ['`dup--big` is named `dup--<variant>`', '`.css` warning']) expect(text).toContain(phrase);
	});

	it('흡수 스킬의 참조 글과 나란히 보기 주소가 같은 공개 묶음의 조각과 두 후보를 가리킨다', async () => {
		const text = await readFile(join(SKILLS, 'absorbing-themes', 'SKILL.md'), 'utf8');
		const root = join(HUB, 'examples/content');
		const files = await readLibraryFolder(root);
		if (!files.ok) throw new Error(JSON.stringify(files.issues));
		const library = readLibrary(files.value);
		if (!library.ok) throw new Error(JSON.stringify(library.issues));
		const folder = await themeApi.folder(root);
		if (!folder.ok) throw new Error(JSON.stringify(folder.issues));
		const { themes, issues } = themeApi.read([...files.value, ...folder.value]);
		expect(issues).toEqual([]);
		const catalog = {
			items: library.value.targets,
			sets: library.value.sets.map(({ id }) => id),
			themes: themes.map(({ meta }) => meta.id)
		};
		const references = [...text.matchAll(/`((?:set|item|theme):[^`<>]+)`/g)].map((match) => match[1]);
		for (const reference of references) {
			const target = parseReference(reference);
			expect(checkReference(target, catalog), reference).toBeNull();
			expect(formatReference(target)).toBe(reference);
		}
		const query = new URLSearchParams(/`\/themes\?([^`]+)`/.exec(text)?.[1]);
		expect(query.get('view')).toBe('pair');
		expect(query.get('stop')).toBe('0');
		const set = library.value.sets.find(({ id }) => id === query.get('set'));
		if (!set) throw new Error('견주기 주소의 묶음을 찾지 못했습니다.');
		expect(references).toContain(formatReference({ set: set.id }));
		for (const { item, piece } of set.members) {
			expect(references).toContain(formatReference({ item, ...(piece && { piece }) }));
		}
		const pair = [query.get('theme'), query.get('other')];
		expect(new Set(pair).size).toBe(2);
		for (const id of pair) {
			expect(references).toContain(formatReference({ theme: id }));
			const candidate = themes.find(({ meta }) => meta.id === id)?.meta;
			expect(candidate).toMatchObject({ set: set.id, status: 'candidate' });
			expect(new Set(candidate?.reinterpret.map(({ how }) => how))).toEqual(new Set(['take', 'change', 'drop']));
		}
	});

	it('장면 작성 스킬은 파일 편집용 작업 사본에서 테마를 검사한 뒤 채우고 다시 확인한다', async () => {
		const skill = join(SKILLS, 'authoring-scenes');
		const text = (await readFile(join(skill, 'SKILL.md'), 'utf8')) + (await readFile(join(skill, 'references', 'styles.md'), 'utf8'));
		expect(text.match(/^pnpm .*themes:fill.*$/gm)).toEqual([
			'pnpm --dir "$HUB" themes:fill brand --check',
			'pnpm --dir "$HUB" themes:fill brand',
			'pnpm --dir "$HUB" themes:fill brand --check'
		]);
	});

	it('반영 스킬의 테마가 공개 예제의 묶음과 실제 조각을 가리킨다', async () => {
		const text = await readFile(join(SKILLS, 'landing-content', 'SKILL.md'), 'utf8');
		const blocks = [...text.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => m[1] ?? '').filter((b) => b.includes('"reinterpret"'));
		expect(blocks).toHaveLength(1);
		const library = await readLibraryFolder(join(HUB, 'examples/content'));
		if (!library.ok) throw new Error(JSON.stringify(library.issues));
		const { themes, issues } = themeApi.read([
			...library.value,
			{ path: 'themes/line-study/theme.css', bytes: new Uint8Array() },
			{ path: 'themes/line-study/theme.json', bytes: Buffer.from(blocks[0]) }
		]);
		expect(issues).toEqual([]);
		expect(themes.find(({ meta }) => meta.id === 'line-study')?.meta).toMatchObject({
			status: 'candidate',
			set: 'reading-patterns',
			sources: [{ item: 'deck-cellular-automata', piece: 'page-4' }]
		});
	});

	it('참고 수집 스킬의 다섯 명령과 재측정·재개 예제가 빌드한 명령의 도움말과 맞는다', async () => {
		const text = await readFile(join(SKILLS, 'collecting-references', 'SKILL.md'), 'utf8');
		const examples = text.split('\n').filter((line) => line.startsWith('pnpm --dir "$HUB" ref:'));
		for (const action of ['site', 'effect', 'deck', 'import', 'canvas']) {
			const help = await run(process.execPath, [join(HUB, 'build', 'ref.js'), action, '--help'], HUB);
			expect(help.code, help.output).toBe(0);
			const uses = examples.filter((line) => line.startsWith('pnpm --dir "$HUB" ref:' + action + ' '));
			if (action === 'import') {
				expect(help.output).toContain('ref:import --repo <체크아웃> --state <상태 폴더> [--set <묶음>] [--item <이름>]');
				expect(uses).toContain('pnpm --dir "$HUB" ref:import --repo "$REPO" --state "$STATE" --set sky --item demo/ref-sun');
			} else {
				expect(help.output).toContain('ref:' + action + ' <');
				expect(uses.some((line) => line.includes('ref:' + action + ' "$')), action).toBe(true);
			}
			if (action === 'canvas') {
				expect(help.output).toContain('ref:canvas <폴더> --from <원래 항목 id> [--slug <이름>]');
				expect(uses).toContain('pnpm --dir "$HUB" ref:canvas "$CANVAS" --from site-coast --slug coast');
			}
			if (action === 'effect') {
				expect(help.output).toContain('--from <초> --to <초>');
				expect(uses.some((line) => / --from [\d.]+ --to [\d.]+$/.test(line))).toBe(true);
			}
			if (action === 'deck') {
				expect(help.output).toContain('ref:deck --item');
				expect(uses.some((line) => line.includes(' --item "$'))).toBe(true);
			}
			if (action === 'deck' || action === 'import' || action === 'canvas') {
				expect(help.output).toContain('--resume');
				expect(uses).toContain('pnpm --dir "$HUB" ref:' + action + ' --resume');
			}
		}
	});

	it('세 작성 스킬이 전송과 독립 들이기를 구분하고 같은 기기에서 보관과 복원으로 안내한다', async () => {
		const help = await run(process.execPath, [join(HUB, 'build', 'hub.js'), '--help'], HUB);
		expect(help.code, help.output).toBe(0);
		const commands = help.output.split(/[\n|]/).map((entry) => entry.trim());
		for (const skill of ['landing-content', 'authoring-decks', 'authoring-scenes']) {
			const text = await readFile(join(SKILLS, skill, 'SKILL.md'), 'utf8');
			const examples = [...text.matchAll(/`hub (sync|share|shared|media add)( [^`\n]+)?`/g)];
			for (const action of ['sync', 'share', 'shared', 'media add']) {
				const uses = examples.filter((match) => match[1] === action);
				expect(uses.length, skill + ' ' + action).toBeGreaterThan(0);
				if (action === 'media add') {
					expect(commands).toContain('media add <파일...>');
					expect(uses.some((match) => match[2]?.trim()), skill).toBe(true);
				} else {
					expect(commands).toContain(action);
					for (const match of uses) expect(match[2], skill + ' ' + match[0]).toBeUndefined();
				}
			}
			expect(text, skill).toContain('./.hub/media-add <file>...');
			expect(text, skill).toContain('hub drop');
			expect(text, skill).toContain('hub restore');
			if (skill === 'landing-content') {
				expect(help.output).toContain('drop [이름] [--preview | --confirm <토큰> [--delete-remote <원격 커밋>]]');
				expect(commands).toContain('restore [<보관 ref> <보관 커밋>]');
				expect(text).toContain('hub drop forum-2026 --preview');
				expect(text).toContain('hub drop forum-2026 --confirm <token> --delete-remote <remote-commit>');
				expect(text).toContain('hub restore <archive-ref> <archive-commit>');
			}
		}
	});

	it('skills/*/examples/scenes/ 의 장면이 빌더를 통과한다', async () => {
		const withExamples = await skillsWithExamples();
		expect(withExamples.length).toBeGreaterThan(0);
		for (const skill of withExamples) {
			// 예제 폴더를 내용 뿌리로 쓴다
			const content = await copySkillContent(skill);
			try {
				const result = await buildGeneration(
					{ hubRoot: HUB, contentRoot: content.root, cacheDir: join(content.dir, 'cache') },
					scanScenes,
					HUB_THEME_CONTRACT,
					quietLog
				);
				expect(result, `${skill}: ${JSON.stringify(result.ok ? null : result.errors, null, 2)}`).toMatchObject({ ok: true });
				expect(content.scenes.length, skill).toBeGreaterThan(0);
				const built = result.ok ? Object.keys(result.manifest.scenes) : [];
				for (const scene of content.scenes) expect(built, skill).toContain(scene);
			} finally {
				await content.cleanup();
			}
		}
	});

	it('authoring-decks 스킬의 예제 덱이 deck-editing의 검사를 경고 없이 통과하고 안정된 꼴로 적혀 있으며, timeline 이 글의 표대로 편다', async () => {
		// 스킬 글의 ```json 블록 가운데 segments 가 있는 것이 예제 덱이다. 그 덱의 장면은 허브의 장면과 스킬의 examples/scenes/ 다
		const text = await readFile(join(SKILLS, 'authoring-decks', 'SKILL.md'), 'utf8');
		const editor = await readFile(join(SKILLS, 'authoring-decks', 'references', 'editor.md'), 'utf8');
		const decks = [...text.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => m[1] ?? '').filter((b) => b.includes('"segments"'));
		expect(decks.length).toBe(1);
		// 예제 표에서 정지 자리별 진행도와 기준 시각(초)을 읽는다
		const table = /\| Stop \| Segment \| Progress \| Reference time \(s\) \|\n\| [-| ]+\|\n((?:\|.*\|\n)+)/.exec(text)?.[1] ?? '';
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
			const linked = await contentLink(root);
			expect(linked.code, linked.output).toBe(0);
			for (const home of SKILL_HOMES) {
				const entry = join(root, home, 'presentation-hub-authoring-decks', 'SKILL.md');
				expect(await readFile(entry, 'utf8'), home).toBe(text);
			}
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
				// 편집기 사용법의 두 주소는 모두 예제 표의 세 번째 자리(첫 조각의 첫 멈춤점)를 연다.
				const links = [...editor.matchAll(/`(\/(?:w\/paper\/)?decks\/[a-z0-9-]+\/edit\?[^`]+)`/g)];
				expect(links).toHaveLength(2);
				const stop = timeline.stops[2];
				const beat = timeline.stops.slice(0, 2).filter((s) => s.segment === stop.segment).length;
				const expected = { segment: timeline.segments[stop.segment].id, beat };
				for (const [i, prefix] of ['', '/w/paper'].entries()) {
					const address = new URL(links[i][1], 'https://example.org');
					expect(address.pathname).toBe(prefix + '/decks/' + String(id) + '/edit');
					expect(readPosition(address.search)).toEqual(expected);
				}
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

	it('장면 작성 스킬의 모핑 앵커 타입을 내용 폴더의 .hub 링크로 가져올 수 있다', async () => {
		const tmp = await tempDir('ph-skill-anchor-');
		try {
			const root = join(tmp.dir, 'content');
			const scene = join(root, 'scenes', 'anchor-check');
			await mkdir(scene, { recursive: true });
			await cp(join(HUB, 'tests/fixtures/content/tsconfig.json'), join(root, 'tsconfig.json'));
			await linkContent(root);
			const text = await readFile(join(root, '.agents/skills/presentation-hub-authoring-scenes/references/rendering.md'), 'utf8');
			const anchor = text.split('\n## Morph anchors\n')[1]?.split('\n## ')[0];
			const example = anchor?.match(/```ts\n([\s\S]*?)\n```/)?.[1];
			if (!example?.includes('SceneAnchor')) throw new Error('모핑 앵커의 타입 가져오기 예가 없다');
			await writeFile(join(scene, 'mount.ts'), example + '\n');
			const checked = await run(process.execPath, [join(HUB, 'node_modules/typescript/bin/tsc'), '--project', 'tsconfig.json', '--pretty', 'false'], root);
			expect(checked.code, checked.output).toBe(0);
		} finally {
			await tmp.cleanup();
		}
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
			expect(skills).toContain('absorbing-themes');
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
			await expectLink(join(root, '.hub/media-add'), MEDIA_ADD_JS);
			await expectLink(join(root, '.hub/pdf'), PDF_JS);
			await expectLink(join(root, '.hub/bake'), BAKE_JS);
			expect((await readdir(join(root, '.hub'))).sort()).toEqual(['bake', 'check', 'media-add', 'pdf', 'scene-kit', 'svelte']);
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

describe('.hub/ 의 명령', () => {
	it('내용 폴더의 명령 모두 #!/usr/bin/env node 로 시작하고 실행 권한이 있다', async () => {
		for (const file of [CHECK_JS, MEDIA_ADD_JS, PDF_JS, BAKE_JS]) {
			const [first] = (await readFile(file, 'utf8')).split('\n');
			expect(first, file).toBe('#!/usr/bin/env node');
			expect((await stat(file)).mode & 0o777, file).toBe(0o755);
		}
	});
});
