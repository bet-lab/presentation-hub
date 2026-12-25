import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { resolveCacheDir } from '../../platform/settings.server.ts';
import { buildGeneration } from './builder.server.ts';
import { findContent } from './content-target.server.ts';
import type { ExpandDeckForCheck } from './deck-check-stops.server.ts';
import { deckCanvas, isJsonValue, sceneMetasOf, type DerivedMediaJson, type OpenedDeckJson, type SceneMetaListJson } from './generation.wire.ts';
import type { ListScenes, ThemeContractJson } from './ports.ts';
import { captureThemeIssue, playerDocument } from './serve.server.ts';

// 덱의 정지 자리마다, 또는 슬라이드마다(--pages slide. 그 슬라이드의 마지막 정지 자리) 한 쪽인 PDF 를 만드는 명령. 허브에서는 pnpm pdf, 내용 폴더에서는 링크 .hub/pdf 로 부른다. 허브 서버 없이 돈다:
// 허브의 빌더로 내용 폴더를 이번 명령만의 임시 캐시에 빌드하고, 덱을 그 세대의 장면 메타로 열어, 발표 화면과 같은 부트 값(파생본 표
// 포함)을 캡처 모드의 플레이어 문서에 넣어 찍는다(포트 CapturePdf). 찍지 못하면 파일을 남기지 않는다.
// 허브는 이 모듈의 링크를 푼 자리에서 찾는다. 환경 변수로 허브를 찾지 않는다.

const USAGE = [
	'쓰는 법:',
	'  .hub/pdf <덱 id> [--out <파일>] [--pages stop|slide] [--engine chromium|webkit]                       내용 리포의 작업 워크트리 맨 위에서',
	'  pnpm pdf <덱 id> [--content <내용 폴더>] [--out <파일>] [--pages stop|slide] [--engine chromium|webkit]   허브 폴더에서',
	'--content 가 없으면 허브의 예제 내용(examples/content), --out 이 없으면 허브 캐시의 exports/<덱 id>.pdf 에 쓴다.',
	'--pages slide 는 슬라이드마다 한 쪽이다(마지막 멈춤의 화면). 적지 않으면 정지 자리마다 한 쪽이다.',
	'--engine webkit 은 WebKit 이 찍은 화면을 깐 그림 PDF 다(두 엔진의 결과를 견주는 데만 쓴다).'
].join('\n');

export type PdfEngineJson = 'chromium' | 'webkit';
/** 쪽을 가르는 단위: 정지 자리마다, 슬라이드마다 */
type PdfPages = 'stop' | 'slide';

/**
 * 덱 하나를 그 세대의 장면 메타로 열고, 그 덱이 가리키는 원본의 파생본 표를 함께 받는다. 배선이 deck-catalog 의 openDeck 으로 열고,
 * openedDeckMediaUses 로 고른 원본을 내용 뿌리를 묶은 media 의 창구(openMediaShelf 의 derived)에 묻는다. 발표 화면과 같은 길이다
 */
export type OpenPrintDeck = (o: {
	contentRoot: string;
	hubRoot: string;
	id: string;
	scenes: SceneMetaListJson;
}) => Promise<{ opened: OpenedDeckJson; derived: DerivedMediaJson }>;

/**
 * 찍을 것. 세대(generationDir, generationId), 캡처 모드의 플레이어 문서, 덱의 논리 캔버스, PDF 의 제목, 엔진이다.
 * path 는 찍을 정지 자리(indices)와 덱의 정지 자리 수(stops)다. null 이면 모든 자리를 찍는다.
 * contentRoot 와 hubRoot 는 매체를 찾을 뿌리다(배선이 그 뿌리를 묶은 media 의 창구를 연다)
 */
export type PdfRequestJson = {
	generationDir: string;
	generationId: string;
	document: string;
	canvas: { w: number; h: number };
	title: string;
	engine: PdfEngineJson;
	path: { stops: number; indices: number[] } | null;
	contentRoot: string;
	hubRoot: string;
};

/** 찍은 PDF 와 쪽 수, 또는 실패한 정지 자리(0부터. 덱을 열지 못했으면 null)와 까닭 */
export type PdfResultJson = { ok: true; pdf: Uint8Array; pages: number } | { ok: false; stop: number | null; message: string };

/** 덱의 PDF 를 찍는다. 배선이 capture 의 capturePdf 에 그 뿌리의 매체 창구를 묶어 건다. 덱과 무관한 실패(브라우저를 띄우지 못했다 등)는 던진다 */
export type CapturePdf = (o: PdfRequestJson) => Promise<PdfResultJson>;

/** PDF 명령이 받는 함수. 빌드에 쓰는 장면 목록과 테마 계약, 덱을 여는 함수, 덱을 정지 자리로 펴는 함수, 찍는 함수다 */
export type PdfPorts = {
	listScenes: ListScenes;
	themeContract: ThemeContractJson;
	openDeck: OpenPrintDeck;
	expandDeck: ExpandDeckForCheck<SceneMetaListJson>;
	capturePdf: CapturePdf;
};

/** 읽은 인자. content 와 out 은 적지 않았으면 null 이다 */
type Args = { deck: string; content: string | null; out: string | null; engine: PdfEngineJson; pages: PdfPages };

/** 값을 받는 선택 인자(--이름 <값>, --이름=<값>)의 값과 그 뒤에 볼 자리. 그 인자가 아니면 null, 값이 없으면 빈 글이다 */
const optionAt = (args: readonly string[], at: number, name: string): { value: string; next: number } | null => {
	const arg = args[at] ?? '';
	if (arg === name) return { value: args[at + 1] ?? '', next: at + 2 };
	return arg.startsWith(`${name}=`) ? { value: arg.slice(name.length + 1), next: at + 1 } : null;
};

const OPTIONS = ['--content', '--out', '--engine', '--pages'] as const;

/** 인자를 읽는다. 쓰는 법과 다르면 null 이다 */
const readArgs = (given: readonly string[]): Args | null => {
	// pnpm 이 스크립트 이름 뒤의 -- 를 그대로 넘길 수 있다
	const args = given[0] === '--' ? given.slice(1) : given;
	const options = new Map<string, string>();
	const decks: string[] = [];
	for (let at = 0; at < args.length; ) {
		const found = OPTIONS.map((name) => ({ name, option: optionAt(args, at, name) })).find((o) => o.option !== null);
		if (found !== undefined && found.option !== null) {
			if (found.option.value === '' || options.has(found.name)) return null;
			if (found.name === '--out' && found.option.value.startsWith('-')) return null;
			options.set(found.name, found.option.value);
			at = found.option.next;
			continue;
		}
		const arg = args[at] ?? '';
		if (arg.startsWith('-')) return null;
		decks.push(arg);
		at += 1;
	}
	const engine = options.get('--engine') ?? 'chromium';
	const pages = options.get('--pages') ?? 'stop';
	const [deck] = decks;
	if (pages !== 'stop' && pages !== 'slide') return null;
	if (deck === undefined || decks.length !== 1 || (engine !== 'chromium' && engine !== 'webkit')) return null;
	return { deck, content: options.get('--content') ?? null, out: options.get('--out') ?? null, engine, pages };
};

/** 같은 폴더의 임시 파일에 다 쓴 뒤 이름을 바꾼다. 도중에 멈춰도 반쯤 쓴 PDF 가 그 자리에 남지 않는다 */
async function writeWhole(file: string, bytes: Uint8Array): Promise<void> {
	await mkdir(dirname(file), { recursive: true });
	const partial = `${file}.${randomBytes(6).toString('hex')}.partial`;
	try {
		await writeFile(partial, bytes, { flag: 'wx' });
		await rename(partial, file);
	} catch (error) {
		await rm(partial, { force: true });
		throw error;
	}
}

const fail = (lines: readonly string[]): number => {
	process.stderr.write(`${lines.join('\n')}\n`);
	return 1;
};

/** 슬라이드마다 마지막 정지 자리. 나타나는 것이 모두 나타난 화면이다 */
const lastStops = (stops: readonly { segment: number }[]): number[] =>
	stops.flatMap((stop, at) => (stops[at + 1]?.segment === stop.segment ? [] : [at]));

/** 빌드하고 덱을 열어 찍는다. 세대는 이번 명령만의 임시 캐시에 쓰고 끝나면 지운다. 종료 코드를 돌려준다 */
async function buildAndPrint(
	read: Args,
	roots: { hubRoot: string; contentRoot: string; out: (id: string) => string },
	ports: PdfPorts
): Promise<number> {
	const { hubRoot, contentRoot } = roots;
	const cacheDir = await mkdtemp(join(await realpath(tmpdir()), 'ph-pdf-'));
	try {
		const built = await buildGeneration({ hubRoot, contentRoot, cacheDir }, ports.listScenes, ports.themeContract);
		if (!built.ok) {
			return fail([
				...built.errors.map((e) => `[${e.rule}]${e.scene === null ? '' : ` ${e.scene}:`} ${e.message}`),
				`pdf: 빌드가 실패해 찍지 않았다(거절 ${built.errors.length}건)`
			]);
		}
		const scenes = sceneMetasOf({ generation: built, lastBuild: null });
		const { opened, derived } = await ports.openDeck({ contentRoot, hubRoot, id: read.deck, scenes });
		if (!opened.ok) {
			return fail([
				...opened.errors.map((e) => `[${e.rule}]${e.path === '' ? '' : ` ${e.path}`} ${e.message}`),
				`pdf: ${read.deck} 덱을 열지 못했다`
			]);
		}
		const issue = captureThemeIssue(built, opened.deck.theme);
		if (issue !== null) return fail([issue, `pdf: 덱이 쓰는 테마(${opened.deck.theme})를 캡처할 수 없다`]);
		const canvas = deckCanvas(opened.deck);
		if (canvas === null) throw new Error('연 덱에 논리 캔버스(canvas)가 없다');
		let path: PdfRequestJson['path'] = null;
		if (read.pages === 'slide') {
			if (!isJsonValue(opened.deck)) throw new Error('연 덱이 JSON 이 아니다');
			const plan = ports.expandDeck(opened.deck, scenes);
			if ('errors' in plan) {
				return fail([...plan.errors.map((e) => `[${e.rule}]${e.path === '' ? '' : ` ${e.path}`} ${e.message}`), `pdf: ${read.deck} 덱을 펴지 못했다`]);
			}
			path = { stops: plan.stops.length, indices: lastStops(plan.stops) };
		}
		const document = await playerDocument({ generation: built, mode: 'capture', opened, derived });
		const result = await ports.capturePdf({
			generationDir: built.dir,
			generationId: built.manifest.id,
			document,
			canvas,
			title: opened.deck.title,
			engine: read.engine,
			path,
			contentRoot,
			hubRoot
		});
		if (!result.ok) {
			// 슬라이드마다 찍을 때는 쪽이 정지 자리와 어긋난다. 찍지 않는 첫 자리에서 멈추면 쪽이 없다
			const page = path === null ? result.stop : path.indices.indexOf(result.stop ?? -1);
			const where = result.stop === null ? '덱을 열지 못했다'
				: `정지 자리 ${result.stop + 1}${page === null || page < 0 ? '' : `(PDF ${page + 1}쪽)`}에서 멈췄다`;
			return fail([`${where}: ${result.message}`, `pdf: ${read.deck} 덱을 찍지 못했다. 파일을 쓰지 않았다`]);
		}
		const out = roots.out(read.deck);
		await writeWhole(out, result.pdf);
		process.stdout.write(`pdf: ${read.deck} 덱의 ${result.pages}쪽(${read.engine})을 썼다: ${out}\n`);
		return 0;
	} finally {
		// 임시 캐시를 지우지 못해도 쓴 PDF 와 종료 코드는 그대로다(시스템의 임시 폴더 안이다)
		await rm(cacheDir, { recursive: true, force: true }).catch((error: unknown) => {
			process.stderr.write(`pdf: 임시 캐시를 지우지 못했다(${cacheDir}): ${error instanceof Error ? error.message : String(error)}\n`);
		});
	}
}

/**
 * PDF 명령의 본체. moduleUrl 은 빌드한 pdf.js 의 주소다. 내용 폴더는 --content 로 적은 폴더, 적지 않았으면 링크로 부른 작업
 * 폴더(.hub/pdf), 그것도 아니면 이 허브 체크아웃의 예제 내용이다. 상대 경로는 링크로 불렀으면 작업 폴더, 아니면 pnpm 을 부른
 * 폴더(INIT_CWD. 없으면 작업 폴더) 기준이다. --out 이 없으면 허브 캐시(HUB_CACHE_DIR, 없으면 사용자 캐시의 presentation-hub)의
 * exports/<덱 id>.pdf 에 쓴다. 테마 계약은 배선이 scene-kit 에서 읽어 넘긴다.
 * 종료 코드를 돌려준다(0 썼다, 1 쓰지 않았다, 2 쓰는 법)
 */
export async function pdfMain(
	args: readonly string[],
	env: NodeJS.ProcessEnv,
	cwd: string,
	moduleUrl: string,
	ports: PdfPorts
): Promise<number> {
	const read = readArgs(args);
	if (read === null) {
		process.stderr.write(`${USAGE}\n`);
		return 2;
	}
	const { hubRoot, base, given, contentRoot } = await findContent({ content: read.content, env, cwd, moduleUrl });
	if (contentRoot === null) {
		process.stderr.write(`내용 폴더가 없다: ${given}\n${USAGE}\n`);
		return 2;
	}
	const out = (id: string): string =>
		read.out !== null ? resolve(base, read.out) : join(resolveCacheDir(env, cwd), 'exports', `${id}.pdf`);
	try {
		return await buildAndPrint(read, { hubRoot, contentRoot, out }, ports);
	} catch (error) {
		return fail([`pdf: 찍지 못했다: ${error instanceof Error ? error.message : String(error)}`]);
	}
}
