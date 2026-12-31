import { spawn } from 'node:child_process';
import { mkdtemp, readdir, readFile, realpath, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hubRootFrom } from '../../platform/settings.server.ts';
import { buildGeneration } from './builder.server.ts';
import { placeOf } from './deck-check.wire.ts';
import {
	BuildFailed,
	BuildPassed,
	DeckMediaIssue,
	MediaFailed,
	MediaNotRun,
	MediaPassed,
	NoSceneSources,
	NothingToDraw,
	OutsideContentFolder,
	ScenesFailed,
	ScenesNotRun,
	ScenesPassed,
	SharedMediaIssue,
	TsconfigMissing,
	TypesFailed,
	TypesPassed,
	type BuildStep,
	type DrawStep,
	type MediaStep,
	type TypeStep
} from './content-check.model.ts';
import { DeckName, Detail, FsPath, InvalidPath, SceneName, type DrawingSignaturesJson } from './generation.values.ts';
import { isJsonValue, type BuiltGenerationJson } from './generation.wire.ts';
import { withoutPins } from './pinned-scene.values.ts';
import type {
	CheckMedia,
	CheckScenes,
	ContentIssueJson,
	ListScenes,
	MediaCheckJson,
	SceneCheckInputJson,
	SceneCheckJson,
	SceneListJson,
	ThemeContractJson
} from './ports.ts';

// 내용 폴더에서 돌리는 검사(.hub/check)와 허브에서 돌리는 pnpm check:scenes. 둘 다 허브의 빌더로 내용 폴더를 빌드하고(금지한 API,
// import 규칙, 컴파일) 그 세대의 장면을 실제 브라우저에 그려 보며(포트 CheckScenes), 그 폴더의 덱이 가리키는 매체가 빠졌는지
// 본다(포트 CheckMedia). .hub/check 는 그 폴더의 tsconfig.json 으로 허브의 svelte-check 도 돌린다. 3단계의 hub check 가 이것을
// 대신한다.
// 허브는 이 모듈의 링크를 푼 자리에서 찾고, .hub/check 가 검사할 내용 폴더는 작업 폴더다. 환경 변수로 허브를 찾지 않는다.

const TSCONFIG = 'tsconfig.json';
const SCENES = 'scenes';

/** join·realpath 를 거친 경로라 늘 절대 경로다. 아니면 결함이다 */
const fsPath = (raw: string): FsPath => {
	const path = FsPath.parse(raw);
	if (path instanceof InvalidPath) throw new Error(`절대 경로가 아니다: ${raw}`);
	return path;
};

const say = (line: string): void => {
	process.stdout.write(`${line}\n`);
};

/** 작업 폴더의 .hub/check 가 이 모듈로 가면 그 폴더의 실제 경로, 아니면 OutsideContentFolder */
async function contentFolderOf(cwd: string, self: string): Promise<string | OutsideContentFolder> {
	const real = await realpath(cwd);
	const linked = await realpath(join(real, '.hub', 'check')).catch(() => null);
	return linked !== null && linked === (await realpath(self)) ? real : new OutsideContentFolder(fsPath(real));
}

/** 빌더의 답이나 기억한 답에서 그려 보는 검사가 쓰는 것 */
type DrawnBuild = Pick<BuiltGenerationJson, 'manifest'> & { drawing?: DrawingSignaturesJson };

/** 세대의 목록을 그려 보는 검사가 받는 꼴로 옮긴다. 미리보기가 JSON 값이 아니면 세대를 만든 쪽의 결함이라 던진다 */
export function manifestToDraw({ manifest, drawing }: DrawnBuild): SceneCheckInputJson['manifest'] {
	const scenes: SceneCheckInputJson['manifest']['scenes'] = {};
	for (const [id, scene] of Object.entries(manifest.scenes)) {
		if (!isJsonValue(scene.preview)) throw new Error(`세대의 목록에 적힌 미리보기가 JSON 값이 아니다: ${id}`);
		scenes[id] = { js: scene.js, css: scene.css, preview: scene.preview, meta: scene.meta };
	}
	const { id, player, themes, signatures } = manifest;
	return {
		id, player, scenes, themes,
		...(signatures && drawing && { drawing: { ...drawing, bake: signatures.bake, themes: signatures.themes } })
	};
}

const failureLine = (f: SceneCheckJson['failures'][number]): Detail =>
	Detail.of(
		`[${f.rule}] ${f.scene}${f.canvas === null ? '' : `(${f.canvas})`}: ${f.message}${f.image === null ? '' : ` 화면: ${f.image}`}`
	);

/** 그려 볼 장면의 id 와, 그 가운데 장면 폴더에 preview.json 을 둔 장면의 id */
type PickedScenes = { scenes: string[]; withPreviewFile: string[] };

/** 빌드가 읽은 장면 목록에서 그려 볼 장면을 고른다 */
type PickScenes = (listed: SceneListJson) => Promise<PickedScenes>;

/**
 * preview.json 을 두었는데 그려 보지 않고 건너뛴 장면. 세대의 목록은 값이 null 인 preview.json 과 없는 미리보기를 가르지
 * 않으므로, 장면 목록이 본 파일로 가른다. 건너뛴 통과로 두지 않고 그리지 못한 장면으로 적는다
 */
const nullPreviews = (picked: PickedScenes, skipped: readonly string[]): SceneCheckJson['failures'] =>
	skipped
		.filter((id) => picked.withPreviewFile.includes(id))
		.map((scene) => ({
			scene,
			rule: 'render-failed',
			canvas: null,
			message: '미리보기(preview.json)의 값이 null 이다. 미리보기는 칸 이름을 열쇠로 둔 JSON 객체다',
			image: null
		}));

/**
 * 세대의 장면을 그려 본다. pickScenes 가 빌드가 읽은 장면 목록(listed)에서 그려 볼 장면을 고른다. 그려 볼 장면이 없으면 브라우저를
 * 띄우지 않고 통과한다. 빌드가 남긴 목록이 없거나 검사를 돌리지 못하면(브라우저를 띄우지 못했다 등) 던지지 않고 그 까닭을 결과로
 * 돌려준다
 */
async function drawStep(
	built: DrawnBuild & { dir: string | null },
	listed: SceneListJson | null,
	pickScenes: PickScenes,
	roots: { hubRoot: string; contentRoot: string },
	checkScenes: CheckScenes
): Promise<DrawStep> {
	try {
		if (listed === null) throw new Error('그려 볼 장면을 고르지 못했다. 빌드가 읽은 장면 목록이 없다');
		const picked = await pickScenes(listed);
		const { scenes } = picked;
		// 기억한 답에는 세대 폴더가 없다. 그릴 장면이 없을 때만 지나간다
		if (built.dir === null) {
			if (scenes.length > 0) throw new Error('그려 볼 세대 폴더가 없다');
			return new ScenesPassed([], []);
		}
		const result = await checkScenes({ generationDir: built.dir, manifest: manifestToDraw(built), scenes, ...roots });
		const failures = [...result.failures, ...nullPreviews(picked, result.skipped)];
		if (failures.length > 0) return new ScenesFailed(failures.map(failureLine));
		if (!result.ok) throw new Error('그려 보는 검사가 찾은 것 없이 실패를 알렸다');
		const skipped = new Set(result.skipped);
		return new ScenesPassed(
			scenes.filter((id) => !skipped.has(id)).map((id) => SceneName.of(id)),
			result.skipped.map((id) => SceneName.of(id))
		);
	} catch (error) {
		return new ScenesNotRun(Detail.of(error instanceof Error ? error.message : String(error)));
	}
}

/**
 * 허브의 빌더로 내용 폴더를 빌드하고, 성공하면 그 세대의 장면을 그려 본다. 세대는 이번 검사만의 임시 캐시에 쓰고 끝나면 지운다.
 * 그려 보는 검사는 세대 폴더의 파일을 읽으므로 지우기 전에 끝까지 기다린다.
 * 설치와 Vite 의 기록은 표준 오류로 간다. 세대 빌드는 테마 정적 검사에 걸린 테마를 빼고 성공하지만, 이 검사는 그것도
 * 실패로 센다(작성자가 고칠 것이다).
 */
async function buildAndDraw(
	hubRoot: string,
	contentRoot: string,
	listScenes: ListScenes,
	themeContract: ThemeContractJson,
	pickScenes: PickScenes,
	checkScenes: CheckScenes
): Promise<[BuildStep, DrawStep]> {
	const cacheDir = await mkdtemp(join(await realpath(tmpdir()), 'ph-check-'));
	// 빌드가 읽은 장면 목록을 붙잡아 두고 그것으로 그릴 장면을 고른다. 다시 읽으면 빌드 도중 바뀐 파일을 보아, 빌드한 세대와
	// 다른 목록(빠진 장면, 그 세대에는 없는 미리보기)으로 고르게 된다
	let listed: SceneListJson | null = null;
	const listing: ListScenes = async (roots) => {
		const result = await listScenes(roots);
		if (result.ok) listed = result.list;
		return result;
	};
	try {
		const result = await buildGeneration({ hubRoot, contentRoot, cacheDir }, listing, themeContract);
		if (result.ok && result.themeErrors.length > 0) {
			return [
				new BuildFailed(result.themeErrors.map((e) => Detail.of(`[${e.rule}] 테마 ${e.theme}: ${e.message}`))),
				new NothingToDraw()
			];
		}
		if (result.ok) {
			return [
				new BuildPassed(Object.keys(withoutPins(result.manifest.scenes)).map((id) => SceneName.of(id))),
				await drawStep(result, listed, pickScenes, { hubRoot, contentRoot }, checkScenes)
			];
		}
		return [
			new BuildFailed(result.errors.map((e) => Detail.of(`[${e.rule}]${e.scene === null ? '' : ` ${e.scene}:`} ${e.message}`))),
			new NothingToDraw()
		];
	} finally {
		await rm(cacheDir, { recursive: true, force: true });
	}
}

const EXAMPLE_CONTENT = ['examples', 'content'];

/**
 * 빌드가 읽은 장면 목록에서 그려 볼 장면을 고른다. 내용 폴더의 장면은 늘 그린다. 허브가 가진 장면은 허브의 예제
 * 내용(examples/content)을 볼 때만 그린다: 허브의 장면은 허브의 검사가 보는 것이고, 내용 폴더의 검사는 그 폴더가 고칠 수 있는
 * 장면만 본다. 목록에는 있는데 세대에 없는 장면은 빼지 않고 넘겨, 그려 보는 검사가 그 장면의 실패로 적게 한다
 */
const scenesToDraw =
	(hubRoot: string, contentRoot: string): PickScenes =>
	async (listed) => {
		const example = await realpath(join(hubRoot, ...EXAMPLE_CONTENT)).catch(() => null);
		const mine = listed.scenes.filter((scene) => example === contentRoot || scene.root === 'content');
		return {
			scenes: mine.map((scene) => scene.id),
			withPreviewFile: mine.filter((scene) => scene.preview !== null).map((scene) => scene.id)
		};
	};

/** 메타 파일의 자리(내용 폴더 기준). media 슬라이스가 쓰는 자리와 같다 */
const metaAt = (sha256: string): string => `media/meta/${sha256.slice(0, 2)}/${sha256}.json`;

/** 빠진 매체 하나의 줄. 바이트가 없으면 media-missing, 메타 파일만 없으면 media-meta-missing 이다 */
const missingLine = (m: MediaCheckJson['missing'][number]): Detail => {
	const where = `덱 ${m.deck}${m.segment === null ? '' : ` 구간 ${m.segment}`}: media:${m.sha256}`;
	if (m.bytes) {
		return Detail.of(
			`[media-meta-missing] ${where} 의 메타 파일이 이 내용 폴더에 없다(${metaAt(m.sha256)}). 원본 파일을 들이기 명령(.hub/media-add)으로 넣고 그 메타 파일을 커밋에 담는다`
		);
	}
	const meta = m.meta ? '' : ` 메타 파일(${metaAt(m.sha256)})도 없다.`;
	return Detail.of(
		`[media-missing] ${where} 의 바이트가 이 기기에 없다.${meta} 원본 파일을 들이기 명령(.hub/media-add)으로 다시 넣는다(같은 바이트면 같은 참조다)`
	);
};

/**
 * 빠진 파생본 하나의 줄. 그 역할로 쓸 파생본의 바이트가 이 기기에 없으면 media-derived-missing, 쓸 파생본의 메타 파일만 없으면
 * media-derived-meta-missing 이다. 둘 다 원본을 다시 들이면 풀린다(파생본을 다시 만들거나, 있던 파생본의 메타 파일을 다시 쓴다)
 */
const derivedLine = (m: MediaCheckJson['derived'][number]): Detail => {
	const where = `덱 ${m.deck}${m.segment === null ? '' : ` 구간 ${m.segment}`}: media:${m.sha256} 의 파생본(${m.role})`;
	if (m.bytes) {
		return Detail.of(
			`[media-derived-meta-missing] ${where} media:${m.derived} 의 메타 파일이 이 내용 폴더에 없다(${metaAt(m.derived)}). 원본 파일을 들이기 명령(.hub/media-add)으로 다시 넣고 그 메타 파일을 커밋에 담는다`
		);
	}
	const meta = m.meta ? '' : ` 메타 파일(${metaAt(m.derived)})도 없다.`;
	return Detail.of(
		`[media-derived-missing] ${where}의 바이트가 이 기기에 없다.${meta} 원본 파일을 들이기 명령(.hub/media-add)으로 다시 넣는다(파생본을 다시 만든다)`
	);
};

/**
 * 내용 폴더의 덱이 가리키는 매체가 빠졌는지 본다. 빌드와 무관하게 돈다. 읽지 못한 덱은 가리키는 매체를 보지 못한 것이라 찾은
 * 것으로 센다. 검사를 돌리지 못하면 던지지 않고 그 까닭을 결과로 돌려준다
 */
async function mediaStep(
	hubRoot: string, contentRoot: string, checkMedia: CheckMedia, reportLibrary?: (issue: string) => void
): Promise<MediaStep> {
	try {
		const result = await checkMedia({ hubRoot, contentRoot });
		const found = (result.issues ?? []).map(({ file, path, rule, message }): DeckMediaIssue | SharedMediaIssue => {
			const where = file + (path ? '#' + path : '');
			if (file.startsWith('library/')) reportLibrary?.(`[${rule}] ${where}`);
			const deck = /^decks\/([^/]+)\/deck\.json$/.exec(file)?.[1];
			const line = Detail.of(`[${rule}] ${where} ${message}`);
			return deck === undefined ? new SharedMediaIssue(line) : new DeckMediaIssue(DeckName.of(deck), line, null, Detail.of(rule), Detail.of(path));
		});
		found.push(
			...result.unreadable.map((deck) => new DeckMediaIssue(
				DeckName.of(deck),
				Detail.of(`[deck-unreadable] 덱 ${deck}: 덱 파일을 읽지 못해 가리키는 매체를 보지 못했다(JSON 이 아니거나 읽을 수 없다)`),
				null, Detail.of('deck-unreadable')
			)),
			...result.missing.filter((m) => !m.skipped).map((m) => new DeckMediaIssue(DeckName.of(m.deck), missingLine(m), m.segment ? Detail.of(m.segment) : null)),
			...result.derived.filter((m) => !m.skipped).map((m) => new DeckMediaIssue(DeckName.of(m.deck), derivedLine(m), m.segment ? Detail.of(m.segment) : null))
		);
		const skipped = [...result.missing, ...result.derived].filter((m) => m.skipped).length;
		const warning = skipped ? ' (제외한 슬라이드의 누락 매체 ' + skipped + '건)' : '';
		const items = result.items ? `와 참고 항목 ${result.items}개` : '';
		return found.length > 0 ? new MediaFailed(found) : new MediaPassed(Detail.of(`덱 ${result.decks}개${items}가 가리키는 매체 ${result.media}개${warning}`));
	} catch (error) {
		return new MediaNotRun(Detail.of(error instanceof Error ? error.message : String(error)));
	}
}

/** 허브에 깔린 svelte-check 의 실행 파일. 그 package.json 의 bin 에서 읽는다 */
async function svelteCheckBin(hubRoot: string): Promise<string> {
	const dir = join(hubRoot, 'node_modules', 'svelte-check');
	const pkg: unknown = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'));
	const bin = typeof pkg === 'object' && pkg !== null && 'bin' in pkg ? pkg.bin : null;
	const named = typeof bin === 'object' && bin !== null && 'svelte-check' in bin ? bin['svelte-check'] : null;
	const file = typeof bin === 'string' ? bin : named;
	if (typeof file !== 'string') throw new Error('허브의 svelte-check 에서 실행 파일을 찾지 못했다');
	return join(dir, file);
}

/** 스킬의 tsconfig.json 이 include 로 고르는 파일 이름(.ts·.svelte) */
const isSceneSource = (name: string): boolean => name.endsWith('.ts') || name.endsWith('.svelte');

/** 빌더처럼 . 으로 시작하는 것과 설치 폴더는 보지 않는다 */
const isSkipped = (name: string): boolean => name.startsWith('.') || name === 'node_modules';

/**
 * dir 아래에 타입 검사할 장면 파일이 하나라도 있는지 본다. 하나도 없으면 svelte-check 가 입력 없음(TS18003)으로
 * 실패하므로 돌리지 않는다. 폴더로 가는 링크는 따라 들어가지 않고 있을 수 있는 것으로 센다. 검사를 건너뛰는 쪽으로 틀리지 않게 한다
 */
async function hasSceneSources(dir: string): Promise<boolean> {
	// scenes/ 가 없으면 볼 것이 없다. 읽지 못하는 다른 까닭은 그대로 던진다
	const entries = await readdir(dir, { withFileTypes: true }).catch((error: unknown) => {
		if (error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return [];
		throw error;
	});
	for (const entry of entries) {
		if (isSkipped(entry.name)) continue;
		const path = join(dir, entry.name);
		if (entry.isDirectory()) {
			if (await hasSceneSources(path)) return true;
			continue;
		}
		if (isSceneSource(entry.name)) return true;
		if (entry.isSymbolicLink() && (await stat(path).catch(() => null))?.isDirectory() === true) return true;
	}
	return false;
}

/** 내용 폴더의 tsconfig.json 으로 svelte-check 를 돌린다. 출력은 그대로 화면에 낸다 */
async function typeStep(hubRoot: string, contentRoot: string, config?: string): Promise<TypeStep> {
	const tsconfig = join(contentRoot, TSCONFIG);
	if ((await stat(tsconfig).catch(() => null))?.isFile() !== true) return new TsconfigMissing(fsPath(tsconfig));
	if (!(await hasSceneSources(join(contentRoot, SCENES)))) return new NoSceneSources();
	const bin = await svelteCheckBin(hubRoot);
	const args = [bin, '--workspace', contentRoot, '--tsconfig', tsconfig, '--output', 'human'];
	if (config) args.push('--config', config);
	const code = await new Promise<number | null>((resolve, reject) => {
		const child = spawn(process.execPath, args, {
			cwd: contentRoot,
			stdio: config ? 'ignore' : ['ignore', 'inherit', 'inherit'],
			timeout: config ? 120_000 : undefined
		});
		child.on('error', reject);
		child.on('close', resolve);
	});
	if (code === null && config) throw new Error('장면 타입 검사가 중단됐습니다.');
	return code === 0 ? new TypesPassed() : new TypesFailed();
}

/**
 * CLI와 같은 매체·타입·그리기 판정이다. 통과하면 null, 실패하면 진단 목록을 돌려준다.
 * config가 null이면 빌더와 타입 검사가 읽는 것이 앞 판과 같은 후보다. 타입과 그림은 앞 판에서 달라질 것이 없어 다시 보지 않는다.
 */
export async function checkCandidateContent(
	roots: { hubRoot: string; contentRoot: string },
	generation: DrawnBuild & { dir: string | null },
	config: string | null,
	ports: { listScenes: ListScenes; checkMedia: CheckMedia; checkScenes: CheckScenes; reportLibrary?: (issue: string) => void },
	enter: (step: 'media' | 'type' | 'scene') => void
): Promise<ContentIssueJson[] | null> {
	const { hubRoot, contentRoot } = roots;
	enter('media');
	const media = await mediaStep(hubRoot, contentRoot, ports.checkMedia, ports.reportLibrary);
	if (media instanceof MediaFailed) {
		return media.found.map((issue) => {
			const line = issue.line.text;
			if (!(issue instanceof DeckMediaIssue)) return { line };
			const index = placeOf(issue.path?.text ?? '').segment;
			return {
				line, deck: issue.deck.text,
				failure: { rule: issue.rule?.text ?? 'media-missing', slide: index === null ? null : index + 1, segment: issue.segment?.text }
			};
		});
	}
	if (!(media instanceof MediaPassed)) throw new Error('매체 검사를 실행하지 못했습니다.');
	if (config === null) return null;
	enter('type');
	const types = await typeStep(hubRoot, contentRoot, config);
	if (!(types instanceof TypesPassed || types instanceof NoSceneSources)) return [{ line: '장면 타입 검사에 실패했습니다.' }];
	enter('scene');
	const listed = await ports.listScenes({ hubScenes: join(hubRoot, 'src/scenes'), contentScenes: join(contentRoot, SCENES) });
	if (!listed.ok) return ['장면 목록을 읽지 못했습니다.', ...listed.errors.map(({ message }) => message)].map((line) => ({ line }));
	const draw = await drawStep(generation, listed.list, scenesToDraw(hubRoot, contentRoot), roots, ports.checkScenes);
	if (draw instanceof ScenesFailed) return draw.lines.map((line) => ({ line: line.text }));
	if (!(draw instanceof ScenesPassed)) throw new Error('장면을 그려 보는 검사를 실행하지 못했습니다.');
	return null;
}

/** 빌드 갈래의 결과를 알린다. 통과면 true */
function reportBuild(step: BuildStep): boolean {
	if (step instanceof BuildPassed) {
		say(`빌드 검사: 통과(허브의 장면까지 ${step.scenes.length}개)`);
		return true;
	}
	if (step instanceof BuildFailed) {
		for (const line of step.lines) say(line.text);
		say(`빌드 검사: 실패(거절 ${step.lines.length}건)`);
		return false;
	}
	const unreachable: never = step;
	return unreachable;
}

/** 그려 보는 갈래의 결과를 알린다. 통과면 true */
function reportDraw(step: DrawStep): boolean {
	if (step instanceof ScenesPassed) {
		const names = (scenes: readonly SceneName[]): string => scenes.map((scene) => scene.text).join(', ');
		const drawn = step.drawn.length === 0 ? '그려 본 장면 0개' : `그려 본 장면 ${step.drawn.length}개: ${names(step.drawn)}`;
		const skipped =
			step.skipped.length === 0
				? ''
				: `. 미리보기(preview.json)가 없어 그려 보지 않은 장면 ${step.skipped.length}개: ${names(step.skipped)}`;
		say(
			step.drawn.length === 0 && step.skipped.length === 0
				? '그려 보는 검사: 그려 볼 장면이 없다'
				: `그려 보는 검사: 통과(${drawn}${skipped})`
		);
		return true;
	}
	if (step instanceof ScenesFailed) {
		for (const line of step.lines) say(line.text);
		say(`그려 보는 검사: 실패(찾은 것 ${step.lines.length}건)`);
		return false;
	}
	if (step instanceof ScenesNotRun) {
		say(`그려 보는 검사: 실패. 검사를 돌리지 못했다: ${step.what.text}`);
		return false;
	}
	if (step instanceof NothingToDraw) {
		say('그려 보는 검사: 빌드가 실패해 그려 보지 않았다');
		return false;
	}
	const unreachable: never = step;
	return unreachable;
}

/** 매체 갈래의 결과를 알린다. 통과면 true */
function reportMedia(step: MediaStep): boolean {
	if (step instanceof MediaPassed) {
		say(`매체 검사: 통과(${step.seen.text})`);
		return true;
	}
	if (step instanceof MediaFailed) {
		for (const { line } of step.found) say(line.text);
		say(`매체 검사: 실패(찾은 것 ${step.found.length}건)`);
		return false;
	}
	if (step instanceof MediaNotRun) {
		say(`매체 검사: 실패. 검사를 돌리지 못했다: ${step.what.text}`);
		return false;
	}
	const unreachable: never = step;
	return unreachable;
}

/** 타입 갈래의 결과를 알린다. 통과면 true */
function reportTypes(step: TypeStep): boolean {
	if (step instanceof TypesPassed) {
		say('타입 검사: 통과');
		return true;
	}
	if (step instanceof TypesFailed) {
		say('타입 검사: 실패');
		return false;
	}
	if (step instanceof TsconfigMissing) {
		say(`타입 검사: 실패. ${TSCONFIG} 이 없다(스킬 presentation-hub-authoring-scenes 의 꼴로 만든다): ${step.file.text}`);
		return false;
	}
	if (step instanceof NoSceneSources) {
		say('타입 검사: 검사할 장면 파일이 없다');
		return true;
	}
	const unreachable: never = step;
	return unreachable;
}

/**
 * .hub/check 의 본체. moduleUrl 은 빌드한 content-check.js 의 주소이고 cwd 는 내용 폴더다. 테마 계약은 배선이 scene-kit 에서 읽어 넘긴다.
 * 빌드, 그려 보는 검사(그 내용 폴더의 장면만), 매체 검사, 타입 검사를 모두 돌려 결과를 모두 알린다. 빌드가 실패하면 그려 보지 않는다.
 * 종료 코드를 돌려준다(0 통과, 1 실패, 2 내용 폴더 밖).
 */
export async function contentCheckMain(
	moduleUrl: string,
	cwd: string,
	listScenes: ListScenes,
	themeContract: ThemeContractJson,
	checkScenes: CheckScenes,
	checkMedia: CheckMedia
): Promise<number> {
	const self = fileURLToPath(moduleUrl);
	const contentRoot = await contentFolderOf(cwd, self);
	if (contentRoot instanceof OutsideContentFolder) {
		process.stderr.write(
			`내용 폴더(.hub/check 가 이 검사를 가리키는 폴더)에서 ./.hub/check 로 돌린다: ${contentRoot.cwd.text}\n`
		);
		return 2;
	}
	const hubRoot = hubRootFrom(self);
	const [build, draw] = await buildAndDraw(
		hubRoot,
		contentRoot,
		listScenes,
		themeContract,
		scenesToDraw(hubRoot, contentRoot),
		checkScenes
	);
	const built = reportBuild(build);
	const drawn = reportDraw(draw);
	const stocked = reportMedia(await mediaStep(hubRoot, contentRoot, checkMedia));
	const typed = reportTypes(await typeStep(hubRoot, contentRoot));
	const passed = built && drawn && stocked && typed;
	say(passed ? '.hub/check: 통과' : '.hub/check: 실패');
	return passed ? 0 : 1;
}

const CHECK_SCENES_USAGE = '쓰는 법: pnpm check:scenes [--content <내용 폴더>]';

/** 인자에서 내용 폴더를 읽는다. 인자가 없으면 빈 글(허브의 예제 내용), 쓰는 법과 다르면 null 이다 */
function contentArg(args: readonly string[]): string | null {
	const [flag, dir, ...rest] = args;
	if (flag === undefined) return '';
	if (flag.startsWith('--content=') && dir === undefined && flag !== '--content=') return flag.slice('--content='.length);
	return flag === '--content' && dir !== undefined && dir !== '' && rest.length === 0 ? dir : null;
}

/**
 * pnpm check:scenes 의 본체. 내용 폴더(--content. 없으면 허브의 examples/content)를 허브의 빌더로 빌드하고 그 세대의 장면을 그려
 * 본다. 허브의 예제 내용을 볼 때는 허브가 가진 장면까지, 다른 내용 폴더를 볼 때는 그 폴더의 장면만 그린다(scenesToDraw).
 * 그 폴더의 덱이 가리키는 매체가 빠졌는지도 본다.
 * 상대 경로는 pnpm 을 부른 폴더(INIT_CWD) 기준이고, 그 값이 없으면 작업 폴더 기준이다. 허브는 이 모듈의 자리에서 찾는다.
 * 종료 코드를 돌려준다(0 통과, 1 실패, 2 쓰는 법).
 */
export async function checkScenesMain(
	args: readonly string[],
	env: NodeJS.ProcessEnv,
	cwd: string,
	moduleUrl: string,
	listScenes: ListScenes,
	themeContract: ThemeContractJson,
	checkScenes: CheckScenes,
	checkMedia: CheckMedia
): Promise<number> {
	// pnpm 이 스크립트 이름 뒤의 -- 를 그대로 넘길 수 있다
	const dir = contentArg(args.filter((arg) => arg !== '--'));
	if (dir === null) {
		process.stderr.write(`${CHECK_SCENES_USAGE}\n`);
		return 2;
	}
	const hubRoot = hubRootFrom(fileURLToPath(moduleUrl));
	const base = env.INIT_CWD !== undefined && env.INIT_CWD !== '' ? env.INIT_CWD : cwd;
	const given = dir === '' ? join(hubRoot, ...EXAMPLE_CONTENT) : resolve(base, dir);
	const contentRoot = await realpath(given).catch(() => null);
	if (contentRoot === null || !(await stat(contentRoot)).isDirectory()) {
		process.stderr.write(`내용 폴더가 없다: ${given}\n${CHECK_SCENES_USAGE}\n`);
		return 2;
	}
	const [build, draw] = await buildAndDraw(
		hubRoot,
		contentRoot,
		listScenes,
		themeContract,
		scenesToDraw(hubRoot, contentRoot),
		checkScenes
	);
	const built = reportBuild(build);
	const drawn = reportDraw(draw);
	const stocked = reportMedia(await mediaStep(hubRoot, contentRoot, checkMedia));
	const passed = built && drawn && stocked;
	say(passed ? 'check:scenes: 통과' : 'check:scenes: 실패');
	return passed ? 0 : 1;
}
