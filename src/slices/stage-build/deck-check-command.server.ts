import { rmSync } from 'node:fs';
import { cp, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { constants, tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { buildGeneration } from './builder.server.ts';
import { isInstalled } from './content-package.server.ts';
import { findContent } from './content-target.server.ts';
import {
	drawnFindings, mediaPath, onlySegment, segmentsOf, stopTally, subtitleClearance, type DrawnStopJson, type ExpandDeckForCheck
} from './deck-check-stops.server.ts';
import { typeFindings } from './deck-check-type.server.ts';
import { deckCheckJson, deckCheckText, placeOf, type ClearanceStopJson, type DeckFindingJson } from './deck-check.wire.ts';
import {
	deckCanvas, isJsonValue, sceneMetasOf,
	type BuiltGenerationJson, type DeckIssueJson, type DerivedMediaJson, type FieldJson, type OpenedDeckJson, type SceneMetaListJson
} from './generation.wire.ts';
import { ContentPackageFile } from './generation.values.ts';
import type { OpenPrintDeck } from './pdf-command.server.ts';
import { deckPins, pinsOf, type PinUseJson } from './pinned-scene.wire.ts';
import { inHubScenes } from './pinned-scenes.server.ts';
import type { CheckMedia, ListScenes, ThemeContractJson } from './ports.ts';
import { captureThemeIssue, playerDocument } from './serve.server.ts';

// 덱 하나를 허브 서버 없이 검사하는 명령(hub deck check). hub pdf 처럼 내용 폴더를 이번 명령만의 임시 캐시에 빌드하고, 덱을 그 세대의
// 장면 메타로 열어 멈춤점마다 그려 본다. 저장하지 않은 편집도 본다. 내용 폴더에는 아무것도 쓰지 않는다.

const USAGE = [
	'사용법: hub deck check <덱 id> [--json] [--no-draw] [--content <내용 폴더>]',
	'  --json      결과를 JSON 하나로 냅니다.',
	'  --no-draw   화면을 그리지 않고 덱의 값과 매체만 검사합니다.',
	'종료 코드 · 0 오류 없음(경고는 있을 수 있습니다) · 1 오류 있음 · 2 검사하지 못함'
].join('\n');

/** 무대가 안내 상자로 대신 그리는 구간이다. 발표할 수 없으니 오류로 센다 */
const UNPLAYABLE = new Set(['unknown-scene', 'scene-version-newer']);
const CHANGED = '검사하는 동안 덱이 바뀌었습니다. 다시 돌리세요.';

/**
 * 정한 자리(indices)를 그려 보고, 내용이 다 든 자리(settled)에서는 본문의 세로 균형도 잰다. 부제 아래 간격과 글의 크기, 그래프 글자의 강약은 자리마다 읽는다.
 * 잇달아 실패해 멈추면 돌려준 자리가 더 적다
 */
export type DrawDeckStops = (o: {
	generationDir: string; generationId: string; canvas: { w: number; h: number }; stops: number;
	documents: { document: string; indices: number[]; settled: number | null }[];
	contentRoot: string; hubRoot: string;
}) => Promise<DrawnStopJson[]>;

export type DeckCheckPorts = {
	listScenes: ListScenes;
	themeContract: ThemeContractJson;
	openDeck: OpenPrintDeck;
	checkMedia: CheckMedia;
	expandDeck: ExpandDeckForCheck<SceneMetaListJson>;
	segmentTitle: (
		segment: { scene: string; props: Record<string, unknown> }, meta: { name: string; fields: Record<string, FieldJson> } | undefined
	) => string;
	drawStops: DrawDeckStops;
	/** 덱의 언어를 테마가 다 지원하지 않는다는 안내. 지원하거나 어느 한쪽의 언어를 모르면 빈 글이다 */
	themeWarning(deck: { theme: string; language?: unknown }, file: { path: string; text: string }): string;
};

type Args = { deck: string; json: boolean; draw: boolean; content: string | null };
type Roots = { contentRoot: string; hubRoot: string };

function readArgs(args: readonly string[]): Args | null {
	try {
		const { values, positionals: [deck, ...rest] } = parseArgs({
			args: [...args], allowPositionals: true,
			options: { json: { type: 'boolean' }, 'no-draw': { type: 'boolean' }, content: { type: 'string' } }
		});
		if (deck === undefined || rest.length > 0 || values.content === '') return null;
		return { deck, json: values.json === true, draw: values['no-draw'] !== true, content: values.content ?? null };
	} catch {
		return null;
	}
}

const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;

/** 임시 폴더는 중단해도 남기지 않는다. 신호를 받으면 바로 끝내고, 띄운 브라우저는 Playwright가 프로세스의 exit에서 거둔다 */
async function withTempFolder<T>(run: (dir: string) => Promise<T>): Promise<T> {
	const dir = await mkdtemp(join(await realpath(tmpdir()), 'ph-deck-check-'));
	const sweep = () => rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
	const stop = (signal: (typeof SIGNALS)[number]) => process.exit(128 + constants.signals[signal]);
	process.on('exit', sweep);
	for (const signal of SIGNALS) process.on(signal, stop);
	try {
		return await run(dir);
	} finally {
		for (const signal of SIGNALS) process.off(signal, stop);
		process.off('exit', sweep);
		await rm(dir, { recursive: true, force: true });
	}
}

/** 장면의 컴파일 경고는 덱의 문제가 아니다. Svelte 플러그인은 빌드의 기록처를 따르지 않고 console.warn에 쓴다 */
async function quietly<T>(run: () => Promise<T>): Promise<T> {
	const { warn } = console;
	console.warn = () => {};
	try {
		return await run();
	} finally {
		console.warn = warn;
	}
}

/**
 * 내용 폴더를 임시 폴더에 빌드한다. 의존성을 아직 설치하지 않은 내용이면 빌더가 내용 폴더에 설치하므로, 장면과 테마를 임시 폴더로
 * 옮겨 거기에 설치하고 빌드한다. 커밋에 묶은 장면은 이 덱이 적은 것(pins)만 원래 폴더의 저장소에서 꺼낸다. 빌드하지 못하면 그 까닭이다
 */
async function build(
	{ contentRoot, hubRoot }: Roots, dir: string, pins: readonly PinUseJson[], ports: DeckCheckPorts
): Promise<BuiltGenerationJson | string> {
	let source = contentRoot;
	if (!(await isInstalled(contentRoot))) {
		source = join(dir, 'content');
		for (const name of ['scenes', 'themes', ...ContentPackageFile.WATCHED.map((file) => file.name)]) {
			await cp(join(contentRoot, name), join(source, name), { recursive: true, verbatimSymlinks: true })
				.catch((error: unknown) => {
					if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
				});
		}
	}
	const built = await quietly(() => buildGeneration(
		{ hubRoot, contentRoot: source, cacheDir: join(dir, 'cache'), isolatedInstall: true, pins: pinsOf(contentRoot, pins) },
		ports.listScenes, ports.themeContract, () => {}
	));
	if (built.ok) return built;
	return [
		'장면과 테마를 빌드하지 못해 덱을 검사하지 못했습니다.',
		...built.errors.map(({ rule, scene, message }) => `[${rule}]${scene === null ? '' : ` ${scene}`} ${message}`)
	].join('\n');
}

const errorsOf = (issues: readonly DeckIssueJson[]): DeckFindingJson[] =>
	issues.map(({ rule, path, message }) => ({ level: 'error', rule, message, stop: null, ...placeOf(path) }));

function themeErrors(built: BuiltGenerationJson, theme: string): DeckFindingJson[] {
	const at = { level: 'error', segment: null, stop: null, path: '/theme' } as const;
	const broken = built.themeErrors.filter((error) => error.theme === theme);
	if (broken.length > 0) return broken.map(({ rule, message }) => ({ ...at, rule, message: `테마 ${theme}: ${message}` }));
	return captureThemeIssue(built, theme) === null ? [] : [{
		...at, rule: 'theme-missing', message: `테마 ${theme}를 찾지 못했습니다. theme을 있는 테마의 id로 고치거나 그 테마를 더하세요.`
	}];
}

/** 이 덱이 적은 묶은 장면 가운데 지금 허브에서 짓지 못한 것. 쓰지 않는 버전의 것은 발표에 나가지 않으므로 경고다 */
function pinFindings({ manifest }: BuiltGenerationJson, pins: readonly PinUseJson[], segments: ReturnType<typeof segmentsOf>): DeckFindingJson[] {
	const failed = new Map(manifest.failedPins?.map(({ name, message }) => [name, message]));
	return pins.flatMap(({ name, path }): DeckFindingJson[] => {
		const why = failed.get(name);
		if (why === undefined) return [];
		const place = placeOf(path);
		const kept = place.path?.startsWith('/takes/');
		const excluded = place.segment !== null && segments[place.segment]?.raw.skip === true;
		const label = excluded ? '제외한 슬라이드의 장면' : kept ? '쓰지 않는 버전의 장면' : '장면';
		return [{
			level: kept || excluded ? 'warning' : 'error', rule: 'pinned-scene', stop: null, ...place,
			message: `${label} ${name} 을 그릴 수 없습니다. ${why}`
		}];
	});
}

/** 이 덱이 가리키는 매체 가운데 빠진 것. 원본이 이 기기에 없는 구간(undrawable)은 그릴 수 없다 */
async function mediaErrors(roots: Roots, id: string, segments: ReturnType<typeof segmentsOf>, ports: DeckCheckPorts) {
	const { missing, derived } = await ports.checkMedia(roots);
	const errors: DeckFindingJson[] = [];
	const undrawable = new Set<number>();
	/** drawn이 false면 그 매체 없이는 그 구간을 그릴 수 없다 */
	const add = (one: { segment: string | null; sha256: string; skipped?: true }, rule: string, message: string, drawn = true): void => {
		if (one.skipped) {
			errors.push({ level: 'warning', rule, message: '제외한 슬라이드 ' + one.segment + ': ' + message, segment: null, stop: null, path: null });
			return;
		}
		const name = ` (media:${one.sha256})`;
		const index = segments.findIndex((segment) =>
			(one.segment === null || segment.id === one.segment) && mediaPath(segment, one.sha256) !== null);
		if (index >= 0) {
			errors.push({
				level: 'error', rule, message: message + (drawn ? '' : ' 이 구간은 그려 보지 않았습니다.') + name,
				segment: index, stop: null, path: mediaPath(segments[index], one.sha256)
			});
			if (!drawn) undrawable.add(index);
			return;
		}
		// 그리는 덱에는 쓰는 버전만 있다. 구간의 내용에 없으면 쓰지 않는 버전이 가리키는 매체다
		const kept = segments.findIndex(({ id }) => id === one.segment);
		errors.push({
			level: 'error', rule, message: (kept < 0 ? '' : '쓰지 않는 버전이 가리킵니다. ') + message + name,
			segment: kept < 0 ? null : kept, stop: null, path: kept < 0 ? null : '/takes'
		});
	};
	const again = '원본 파일을 hub media add로 다시 넣으세요.';
	for (const one of missing.filter(({ deck }) => deck === id)) {
		if (one.bytes) {
			add(one, 'media-meta-missing', `매체의 정보 파일이 media/meta에 없습니다. ${again}`);
			continue;
		}
		const both = one.meta ? '이 기기에 매체 파일이 없습니다.' : '이 기기에 매체 파일이 없고 media/meta에 정보 파일도 없습니다.';
		add(one, 'media-missing', `${both} ${again}`, false);
	}
	for (const one of derived.filter(({ deck }) => deck === id)) {
		const what = one.bytes ? '정보 파일이 media/meta에 없습니다.' : '파일이 이 기기에 없습니다.';
		add(one, one.bytes ? 'media-derived-meta-missing' : 'media-derived-missing', `발표 때 쓸 파생본(${one.role})의 ${what} ${again}`);
	}
	return { errors, undrawable };
}

type Checked = {
	segments: ReturnType<typeof segmentsOf>; scenes: SceneMetaListJson; stops: number; drawn: number;
	clearance?: ClearanceStopJson[]; findings: DeckFindingJson[];
};

/** 연 덱의 값, 테마, 매체와 전환을 보고 멈춤점마다 그려 본다 */
async function checkOpened(
	roots: Roots, built: BuiltGenerationJson, scenes: SceneMetaListJson,
	opened: Extract<OpenedDeckJson, { ok: true }>, derived: DerivedMediaJson, read: Args, ports: DeckCheckPorts
): Promise<Checked> {
	const { deck, warnings } = opened;
	const segments = segmentsOf(deck);
	if (!isJsonValue(deck)) throw new Error('연 덱이 JSON이 아닙니다.');
	const plan = ports.expandDeck(deck, scenes);
	if ('errors' in plan) return { segments, scenes, stops: writtenStops(segments), drawn: 0, findings: errorsOf(plan.errors) };

	const theme = themeErrors(built, deck.theme);
	const media = await mediaErrors(roots, read.deck, segments, ports);
	const themeFile = `themes/${deck.theme}/theme.json`;
	const language = theme.length ? '' : ports.themeWarning(deck, {
		path: themeFile, text: await readFile(join(roots.contentRoot, themeFile), 'utf8').catch(() => '')
	});
	const skipped = new Set(media.undrawable);
	const findings: DeckFindingJson[] = [...theme, ...media.errors];
	if (language) findings.push({ level: 'warning', rule: 'theme-language', message: language, segment: null, stop: null, path: '/theme' });
	if (segments.length === 0) {
		findings.push({
			level: 'error', rule: 'no-segments', segment: null, stop: null, path: '/segments',
			message: '구간이 하나도 없어 발표할 수 없습니다. 구간을 넣으세요.'
		});
	}
	for (const { rule, path, message } of warnings) {
		const place = placeOf(path);
		// 쓰지 않는 버전은 발표에 나가지 않으므로 그 장면을 그릴 수 없어도 경고다
		const unplayable = UNPLAYABLE.has(rule) && !place.path?.startsWith('/takes/');
		if (unplayable && place.segment !== null) skipped.add(place.segment);
		findings.push({ level: unplayable ? 'error' : 'warning', rule, message, stop: null, ...place });
	}
	for (const [segment, { warnings: texts }] of plan.segments.entries()) {
		for (const message of texts) findings.push({ level: 'warning', rule: 'transition', message, segment, stop: null, path: '/enter' });
	}
	const checked = { segments, scenes, stops: plan.stops.length, drawn: 0, findings };
	if (!read.draw || theme.length > 0) return checked;

	const canvas = deckCanvas(deck);
	if (canvas === null) throw new Error('연 덱에 캔버스(canvas)가 없습니다.');
	const beatDur = (scene: string) => scenes.scenes.find(({ id }) => id === scene)?.beatDur;
	const documents: Parameters<DrawDeckStops>[0]['documents'] = [];
	const inHub = inHubScenes(roots.hubRoot);
	const contentScenes = new Set<number>();
	for (const [index, { scene }] of segments.entries()) {
		if (skipped.has(index)) continue;
		const indices = plan.stops.flatMap((stop, at) => stop.segment === index ? [at] : []);
		// 균형과 글자 크기는 내용 폴더의 장면만 잰다. 허브의 장면은 자리와 크기를 스스로 정하고, 덱을 만드는 사람이 일부러 두었다고
		// 표시할 길도 없다. 그래프 글자의 강약은 테마가 정하므로 허브의 장면에서도 본다. 뒤 구간이 이어 그리는 장면은 이 구간의 끝에서 아직
		// 다 들지 않아 균형을 재지 않는다
		const own = !(await inHub(scene));
		if (own) contentScenes.add(index);
		const balanced = own && plan.segments.every(({ continueFrom }) => continueFrom !== index);
		documents.push({
			document: await playerDocument({
				generation: built, mode: 'capture', opened: { ok: true, deck: onlySegment(deck, index, beatDur), warnings: [] }, derived
			}),
			indices, settled: balanced ? indices.at(-1) ?? null : null
		});
	}
	const drawn = documents.length === 0 ? [] : await ports.drawStops({
		generationDir: built.dir, generationId: built.manifest.id, canvas, stops: plan.stops.length, documents, ...roots
	});
	const gaps = subtitleClearance(plan.stops, drawn, contentScenes);
	findings.push(...gaps.findings);
	findings.push(...drawnFindings(deck, plan.stops, drawn, new Set(warnings.map(({ path }) => path))));
	findings.push(...typeFindings(plan.stops, drawn.map((stop) => {
		const type = stop.ok ? stop.type ?? null : null;
		return { at: stop.at, type: type && !contentScenes.has(plan.stops[stop.at]?.segment ?? -1) ? { ...type, texts: [] } : type };
	})));
	const tally = stopTally(plan.stops, documents.map(({ indices }) => indices), drawn);
	findings.push(...tally.findings);
	return { ...checked, drawn: tally.drawn, clearance: gaps.clearance };
}

const writtenStops = (segments: ReturnType<typeof segmentsOf>): number =>
	segments.reduce((sum, { beats }) => sum + 1 + beats.length, 0);

const parsed = (bytes: Buffer | null): unknown => {
	try {
		return JSON.parse(String(bytes));
	} catch {
		return null;
	}
};

async function check(roots: Roots, read: Args, dir: string, ports: DeckCheckPorts): Promise<number> {
	const file = join(roots.contentRoot, 'decks', read.deck, 'deck.json');
	const bytes = () => readFile(file).catch(() => null);
	const open = (scenes: SceneMetaListJson) => ports.openDeck({ ...roots, id: read.deck, scenes });
	const rejected = (issues: readonly DeckIssueJson[], text: Buffer | null, scenes: SceneMetaListJson): Checked => {
		const segments = segmentsOf(parsed(text));
		return { segments, scenes, stops: writtenStops(segments.filter(({ raw }) => raw.skip !== true)), drawn: 0, findings: errorsOf(issues) };
	};
	const examine = async (before: Buffer | null): Promise<Checked | string> => {
		// 덱 전체가 틀려 구간을 볼 수 없으면 장면을 빌드하지 않고 답한다
		const none = { scenes: [] };
		const { opened: first } = await open(none);
		if (!first.ok && first.errors.every(({ path }) => placeOf(path).segment === null)) return rejected(first.errors, before, none);
		const original = parsed(before);
		const pins = deckPins(original);
		const built = await build(roots, dir, pins, ports);
		if (typeof built === 'string') return built;
		const scenes = sceneMetasOf({ generation: built, lastBuild: null });
		const { opened, derived } = await open(scenes);
		if (!opened.ok) return rejected(opened.errors, before, scenes);
		const checked = await checkOpened(roots, built, scenes, opened, derived, read, ports);
		// 그림과 진단은 발표 순서다. 파일에서 읽은 묶은 장면과 대조하기 전에 파일의 자리로 돌린다.
		const segments = opened.sourceIndices ? segmentsOf(original) : checked.segments;
		const unbuilt = pinFindings(built, pins, segments);
		const look = (path: string | null) => path?.replace(/\/(?:scene|at)$/, '');
		const findings = checked.findings.map((issue) => {
			const segment = issue.segment === null ? null : opened.sourceIndices?.[issue.segment] ?? issue.segment;
			return { ...issue, segment };
		}).filter((issue) => issue.rule !== 'unknown-scene' || !unbuilt.some(({ segment, path }) =>
			segment === issue.segment && look(path) === look(issue.path)));
		return { ...checked, segments, findings: [...findings, ...unbuilt] };
	};

	const before = await bytes();
	const examined = await examine(before);
	if (typeof examined === 'string') return refuse(examined);
	const after = await bytes();
	if (before === null ? after !== null : after === null || !before.equals(after)) return refuse(CHANGED);
	const { segments, scenes, stops, drawn, clearance = [], findings } = examined;

	const metas = new Map(scenes.scenes.map((meta) => [meta.id, meta]));
	const report = deckCheckJson({
		deck: read.deck, stops, drawn, clearance, findings, excluded: segments.filter(({ raw }) => raw.skip === true).length,
		segments: segments.map((segment) => ({
			id: segment.id, scene: segment.scene, title: ports.segmentTitle(segment, metas.get(segment.scene))
		}))
	});
	process.stdout.write(`${read.json ? JSON.stringify(report) : deckCheckText(report).join('\n')}\n`);
	return report.issues.some(({ level }) => level === 'error') ? 1 : 0;
}

const refuse = (message: string): number => {
	process.stderr.write(`${message.split('\n').map((line) => line.replace(/\p{Cc}/gu, ' ')).join('\n')}\n`);
	return 2;
};

/**
 * 덱 검사 명령의 본체. moduleUrl 은 빌드한 pdf.js 의 주소이고 내용 폴더를 정하는 법은 hub pdf 와 같다(content-target.server.ts).
 * 종료 코드를 돌려준다(0 오류 없음, 1 오류 있음, 2 검사하지 못함). 검사하지 못한 까닭은 표준 오류에만 쓴다
 */
export async function deckCheckMain(
	args: readonly string[], env: NodeJS.ProcessEnv, cwd: string, moduleUrl: string, ports: DeckCheckPorts
): Promise<number> {
	const read = readArgs(args);
	if (read === null) return refuse(USAGE);
	try {
		const { hubRoot, given, contentRoot } = await findContent({ content: read.content, env, cwd, moduleUrl });
		if (contentRoot === null) return refuse(`내용 폴더가 없습니다: ${given}\n${USAGE}`);
		return await withTempFolder((dir) => check({ hubRoot, contentRoot }, read, dir, ports));
	} catch (error) {
		return refuse(`덱을 검사하지 못했습니다. ${error instanceof Error ? error.message : String(error)}`);
	}
}
