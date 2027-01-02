import { createHash, randomUUID } from 'node:crypto';
import { realpath, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { json } from 'node:stream/consumers';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import * as v from 'valibot';
import { cacheDirPath, hubRootFrom } from '../../platform/settings.server.ts';
import { withBakeLock, writeExport } from './bake-output.server.ts';
import { protectedRoots, type BakeSourcePorts, type Roots } from './bake-sources.server.ts';
import { withBakeSources, type SingleFileJson } from './builder.server.ts';
import { withoutNotes } from './bake-notes.wire.ts';
import type { BuildRequestJson, OpenedDeckJson, PresenterDeckJson, SceneMetaListJson } from './generation.wire.ts';
import { exportSelection, type ExportSelectionJson } from './export-selection.wire.ts';
import { pinsOfKeys } from './pinned-scene.values.ts';
import { deckPinNames } from './pinned-scenes.server.ts';
import type { ListScenes, ThemeContractJson } from './ports.ts';
import { themeCssForBake, withEmbeddedFonts } from './theme-css.server.ts';

const USAGE = [
	'쓰는 법:',
	'  pnpm bake <덱 id> [--mode inline|folder] [--no-notes] [--content <내용 폴더>] [--out <파일>]',
	'  .hub/bake <덱 id> [--mode inline|folder] [--no-notes] [--out <파일>]',
	'기본값은 inline 이다. --out 이 없으면 허브 캐시의 exports/ 아래에 HTML 또는 ZIP 파일을 쓴다.',
	'두 형식 모두 발표자 노트를 포함한다. --no-notes 를 붙이면 노트를 뺀다.'
].join('\n');

type Args = { id: string; content?: string; mode: 'inline' | 'folder'; out?: string; notes: boolean };

function readArgs(given: readonly string[]): Args | null {
	try {
		const { values, positionals, tokens } = parseArgs({
			args: given[0] === '--' ? given.slice(1) : [...given],
			options: { mode: { type: 'string' }, content: { type: 'string' }, out: { type: 'string' }, 'no-notes': { type: 'boolean' } },
			allowPositionals: true,
			tokens: true
		});
		if (tokens.filter((token) => token.kind === 'option').length !== Object.keys(values).length) return null;
		const [id] = positionals;
		const { mode = 'inline', content, out } = values;
		if (!id || positionals.length !== 1 || content === '' || out === '' || (mode !== 'inline' && mode !== 'folder')) return null;
		return { id, content, mode, out, notes: !values['no-notes'] };
	} catch {
		return null;
	}
}

type Use = { ref: string; pixels: boolean };
type Opened = Extract<OpenedDeckJson, { ok: false }> | {
	ok: true;
	sourceIndices?: number[];
	deck: {
		firstPage?: number;
		theme: string;
		segments: { id: string; scene: string; sceneVersion: number; enter?: { kind: string } }[];
		[key: string]: unknown;
	};
};

/** ph-data.data 에 싣는 값. 구운 파일의 두 창이 이 덱과 시계 순서대로 정리한 노트를 함께 쓴다. */
export type BakedDeckDataJson = {
	deck: { [key: string]: unknown };
	sceneMetas: SceneMetaListJson;
	presenter: PresenterDeckJson & { baked?: { deck: string; revision: string } };
	aliases: Record<string, string>;
};

type BakeInput = {
	entry: string;
	sceneIds: string[];
	media: Use[];
	data: BakedDeckDataJson;
};
type BakeFailure = { ok: false; errors: { rule: string; message: string; scene?: string | null }[] };
type Build = (input: { entry: string; sceneIds: string[] }) => Promise<
	SingleFileJson & { theme?: { tokens: Record<string, string>; fontNotices: string[] } }
>;

/** 배선이 장면 목록, 덱·발표자 노트·매체 사용처, 매체 창구, 글꼴과 HTML 을 굽는 함수를 건다. */
export type BakePorts = BakeSourcePorts & {
	listScenes: ListScenes;
	themeContract: ThemeContractJson;
	deckIdIssue: (id: string) => { rule: string; message: string } | null;
	openDeck: (o: { contentRoot: string; id: string; scenes: SceneMetaListJson; address?: { run: string } }) => Promise<{
		tag?: string;
		opened: Opened;
		presenter: PresenterDeckJson | null;
		uses: Use[];
	}>;
	selectMedia: (roots: Roots, uses: Use[]) => Promise<{ media: Use[]; aliases: Record<string, string> }>;
	subsetFonts: (input: {
		fonts: { path: string; bytes: Uint8Array }[];
		js: string;
		css: string;
		data: BakedDeckDataJson;
	}) => Promise<Record<string, string>>;
	bake: (roots: Roots, input: Omit<BakeInput, 'data'> & { data: object; mode: Args['mode']; outDir: string }, build: Build) =>
		Promise<{ ok: true; files: string[] } | BakeFailure>;
	bakePair: (roots: Roots, input: BakeInput & { inlineDir: string; folderDir: string }, build: Build) =>
		Promise<{ ok: true; inline: string[] | 'too-large'; folder: string[] } | BakeFailure>;
};

const rejected = (rule: string, message: string): BakeFailure => ({ ok: false, errors: [{ rule, message }] });

/** 덱을 쓰는 규칙대로 중첩 값의 -0 도 0 으로 보낸다. 원본과 범용 굽기 요청의 검사는 그대로 둔다. */
function deckForBake(deck: object): Record<string, unknown> {
	const normalize = (value: unknown): unknown => {
		if (Array.isArray(value)) return value.map(normalize);
		if (value !== null && typeof value === 'object') return deckForBake(value);
		return Object.is(value, -0) ? 0 : value;
	};
	return Object.fromEntries(Object.entries(deck).map(([key, value]) => [key, normalize(value)]));
}

/** 메타를 만든 사본에서 장면·테마를 고르고 덱의 원본 참조는 유지한다. 매체 검사 뒤 build가 성공하면 발표자 판이 확정된다. */
export async function buildDeck<T>(
	req: BuildRequestJson & { selection?: ExportSelectionJson }, id: string, ports: BakePorts,
	render: (input: BakeInput, build: Build, source: { generationId: string; deck: Extract<Opened, { ok: true }>['deck'] }) => Promise<T>
): Promise<T | BakeFailure> {
	const { hubRoot, contentRoot } = req;
	const pinned = await deckPinNames(contentRoot, id);
	return withBakeSources<T | BakeFailure>(req, ports.listScenes, ports.themeContract, async (source) => {
		const { selection } = req;
		const { opened, presenter, uses, tag } = await ports.openDeck({
			contentRoot, id, scenes: source.scenes, ...(selection && { address: { run: selection.run } })
		});
		// 부모의 조회 뒤 파일이 바뀔 수 있어 실제로 굽는 원문과 장면 사본에서 대조한다.
		if (selection && (selection.tag !== tag || selection.generation !== source.generationId)) {
			return rejected('export-changed', '덱이나 발표 구성이 바뀌었습니다.');
		}
		if (!opened.ok) {
			return { ok: false, errors: opened.errors.map(({ rule, path, message }) => ({ rule, message: `${path} ${message}`.trim() })) };
		}
		const { deck } = opened;
		if (presenter === null || presenter.stops.length === 0) return rejected('deck-empty', '덱에 정지 자리가 없다');
		const theme = source.themes.passed.find(({ id }) => id === deck.theme);
		if (theme === undefined) {
			const errors = source.themes.themeErrors.filter((e) => e.theme === deck.theme);
			if (!errors.length) return rejected('theme-missing', `테마를 찾지 못했다: ${deck.theme}`);
			return { ok: false, errors: errors.map((e) => ({ rule: e.rule, message: `테마 ${e.theme}: ${e.message}` })) };
		}
		const scenes = new Map(source.scenes.scenes.map((scene) => [scene.id, scene]));
		for (const [index, segment] of deck.segments.entries()) {
			const scene = scenes.get(segment.scene);
			if (!scene) return rejected('scene-missing', `장면을 찾지 못했다: ${segment.scene}`);
			// 장면 판을 바꾸는 migrate 는 브라우저에서만 돈다. 칸이 바뀌면 굽기 전에 고른 매체가 빠질 수 있다.
			if (segment.sceneVersion !== scene.version) {
				const title = `${index + (deck.firstPage ?? 1)}번 슬라이드(${segment.id})`;
				return rejected('scene-version', segment.sceneVersion < scene.version
					? `${title}는 이전 판의 ${scene.id} 장면을 씁니다. 편집기의 ‘내용’에서 ‘새 판으로 옮기기’를 누른 뒤 다시 내보내세요.`
					: `${title}는 현재 허브가 지원하는 ${scene.id} 장면보다 새 판을 씁니다.`);
			}
		}
		const used = new Set(deck.segments.map((segment) => segment.scene));
		const sceneMetas = { scenes: source.scenes.scenes.filter((scene) => used.has(scene.id)) };
		const transitions = deck.segments.map((segment) => segment.enter?.kind ?? 'cut');
		const { media, aliases } = await ports.selectMedia({ hubRoot, contentRoot }, uses);
		// 노트를 뺀 사본도 같은 baked를 쓴다. 묶음이 완성된 뒤 HTML에 쓰기 전에 판을 채운다.
		const baked = { deck: id, revision: '' };
		const data = { deck: deckForBake(deck), sceneMetas, presenter: { ...presenter, baked }, aliases };
		const entry = join(hubRoot, 'src/apps/player/baked.ts');
		const input = { entry, sceneIds: [...used], media, data };
		return render(input, async (requested) => {
			// 묶은 JS·CSS 로 글꼴을 줄인 뒤에야 테마 CSS 가 완성된다. 그때까지 다른 규칙과 합쳐지지 않는 자리를 둔다.
			const slot = `ph-theme-${randomUUID()}`;
			const themeSlot = `${slot}{--${slot}:0}`;
			const built = await source.build({ ...requested, themeSlot }, transitions);
			if (!built.ok || built.leftovers.length) return built;
			const [playerCss, sceneCss, extra] = built.css.split(themeSlot);
			if (sceneCss === undefined || extra !== undefined) throw new Error('묶은 CSS 에서 테마를 넣을 자리를 찾지 못했다');
			const styles = (themeCss: string) => [playerCss, themeCss, sceneCss].join('\n');
			const css = themeCssForBake(theme.css.toString('utf8'));
			const urls = await ports.subsetFonts({ fonts: theme.fonts, js: built.js, css: styles(css), data });
			const style = styles(withEmbeddedFonts(css, urls));
			const metadata = await source.metadata(theme);
			// 세대에는 쓰지 않은 장면과 ZIP 출력 코드까지 들어간다. 기록의 판에는 이 덱에 실을 내용만 넣는다.
			baked.revision = createHash('sha256').update(JSON.stringify([
				deck, sceneMetas, presenter, media, aliases, built.js, style, metadata.tokens
			])).digest('hex');
			return { ...built, css: style, theme: metadata };
		}, { generationId: source.generationId, deck });
	}, pinned);
}

function usage(message?: string): number {
	process.stderr.write(`${message ? message + '\n' : ''}${USAGE}\n`);
	return 2;
}

/** 허브 서버 없이도 실행한다. 내용 폴더에 걸린 링크로 부르면 그 워크트리의 덱을 쓴다. */
export async function bakeMain(
	given: readonly string[], env: NodeJS.ProcessEnv, cwd: string, moduleUrl: string, ports: BakePorts
): Promise<number> {
	// 허브에서만 표준 입력으로 판을 넘긴다. 읽지 못하면 전체 덱으로 대신하지 않는다.
	const fromHub = given[0] === '--hub-export';
	const args = readArgs(fromHub ? given.slice(1) : given);
	if (!args) return usage();
	try {
		const request = fromHub ? v.parse(v.strictObject({ selection: exportSelection, pins: v.array(v.string()) }), await json(process.stdin)) : undefined;
		if (fromHub) console.log = console.info = console.debug = (...messages: unknown[]) => console.error(...messages);
		const self = await realpath(fileURLToPath(moduleUrl));
		const hubRoot = hubRootFrom(self);
		const linked = await realpath(join(cwd, '.hub', 'bake')).catch(() => null) === self;
		if (linked && args.content !== undefined) return usage();
		const base = linked ? cwd : (env.INIT_CWD || cwd);
		const path = args.content ? resolve(base, args.content) : linked ? cwd : join(hubRoot, 'examples/content');
		const contentRoot = await realpath(path).catch(() => null);
		if (contentRoot === null || !(await stat(contentRoot)).isDirectory()) return usage(`내용 폴더가 없다: ${path}`);
		const issue = ports.deckIdIssue(args.id);
		if (issue) throw new Error(`[${issue.rule}] ${issue.message}`);
		const roots = { hubRoot, contentRoot };
		const sources = await protectedRoots(roots, ports);
		return await withBakeLock(cacheDirPath(env, cwd), sources, async (cacheDir, cache) => {
			const dir = join(cacheDir, 'result');
			// 자동 굽기처럼 이 세대가 보관한 장면도 같은 키로 다시 짓는다.
			const choice = request && { selection: request.selection, pins: pinsOfKeys(contentRoot, request.pins) };
			const result = await buildDeck({ ...roots, cacheDir, ...choice }, args.id, ports, async (input, build) => {
				const data = args.notes ? input.data : withoutNotes(input.data);
				return data ? ports.bake(roots, { ...input, data, mode: args.mode, outDir: dir }, build) : rejected('notes', '발표자 노트를 빼지 못했다');
			});
			if (!result.ok) {
				if (fromHub) {
					process.stdout.write(JSON.stringify(result.errors[0]?.rule ?? 'failed') + '\n');
					return 0;
				}
				for (const error of result.errors) process.stderr.write(`[${error.rule}] ${error.scene ? error.scene + ': ' : ''}${error.message}\n`);
				process.stderr.write(`bake: ${args.id} 덱을 굽지 못했다\n`);
				return 1;
			}
			// openDeck 이 검증한 덱 id 만 경로에 넣는다.
			const ext = args.mode === 'inline' ? 'html' : 'zip';
			const out = args.out ? resolve(base, args.out) : join(cache, 'exports', `${args.id}.${ext}`);
			const { target, size } = await writeExport(out, cache, sources, { dir, mode: args.mode, files: result.files });
			process.stdout.write(fromHub ? '"ready"\n' : `bake: ${target} (${size}바이트)\n`);
			return 0;
		}, (message) => {
			process.stderr.write(`bake: ${args.id} 덱을 굽지 못했다: ${message}\n`);
			return 1;
		});
	} catch (error) {
		process.stderr.write(`bake: ${args.id} 덱을 굽지 못했다: ${error instanceof Error ? error.message : String(error)}\n`);
		return 1;
	}
}
