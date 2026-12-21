import { randomUUID } from 'node:crypto';
import { realpath, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { cacheDirPath, hubRootFrom } from '../../platform/settings.server.ts';
import { withBakeLock, writeExport } from './bake-output.server.ts';
import { withBakeSources, type SingleFileJson } from './builder.server.ts';
import type { BuildRequestJson, OpenedDeckJson, PresenterDeckJson, SceneMetaListJson } from './generation.wire.ts';
import type { ListScenes, ThemeContractJson } from './ports.ts';
import { withEmbeddedFonts } from './theme-css.server.ts';

const USAGE = [
	'쓰는 법:',
	'  pnpm bake <덱 id> [--mode inline|folder] [--content <내용 폴더>] [--out <파일>]',
	'  .hub/bake <덱 id> [--mode inline|folder] [--out <파일>]',
	'기본값은 inline 이다. --out 이 없으면 허브 캐시의 exports/ 아래에 HTML 또는 ZIP 파일을 쓴다.',
	'두 형식 모두 발표자 노트를 포함한다.'
].join('\n');

type Args = { id: string; content?: string; mode: 'inline' | 'folder'; out?: string };

function readArgs(given: readonly string[]): Args | null {
	try {
		const { values, positionals, tokens } = parseArgs({
			args: given[0] === '--' ? given.slice(1) : [...given],
			options: { mode: { type: 'string' }, content: { type: 'string' }, out: { type: 'string' } },
			allowPositionals: true,
			tokens: true
		});
		if (tokens.filter((token) => token.kind === 'option').length !== Object.keys(values).length) return null;
		const [id] = positionals;
		const { mode = 'inline', content, out } = values;
		if (!id || positionals.length !== 1 || content === '' || out === '' || (mode !== 'inline' && mode !== 'folder')) return null;
		return { id, content, mode, out };
	} catch {
		return null;
	}
}

type Use = { ref: string; pixels: boolean };
type Roots = { hubRoot: string; contentRoot: string };
type Opened = Extract<OpenedDeckJson, { ok: false }> | {
	ok: true;
	deck: {
		theme: string;
		segments: { scene: string; sceneVersion: number; enter?: { kind: string } }[];
		[key: string]: unknown;
	};
};

/** ph-data.data 에 싣는 값. 구운 파일의 두 창이 이 덱과 시계 순서대로 정리한 노트를 함께 쓴다. */
export type BakedDeckDataJson = {
	deck: { [key: string]: unknown };
	sceneMetas: SceneMetaListJson;
	presenter: PresenterDeckJson;
	aliases: Record<string, string>;
};

type BakeInput = {
	entry: string;
	sceneIds: string[];
	mode: 'inline' | 'folder';
	media: Use[];
	data: BakedDeckDataJson;
	outDir: string;
};
type BakeResult = { ok: true; files: string[] } | { ok: false; errors: { rule: string; message: string; scene?: string | null }[] };
type Build = (input: { entry: string; sceneIds: string[] }) => Promise<
	SingleFileJson & { theme?: { tokens: Record<string, string>; fontNotices: string[] } }
>;

/** 배선이 장면 목록, 덱·발표자 노트·매체 사용처, 매체 창구, 글꼴과 HTML 을 굽는 함수를 건다. */
export type BakePorts = {
	listScenes: ListScenes;
	themeContract: ThemeContractJson;
	readCheckout: (folder: string) => Promise<{ commonDir: string } | null>;
	deckIdIssue: (id: string) => { rule: string; message: string } | null;
	deckSourcePaths: (contentRoot: string) => Promise<string[]>;
	mediaSourcePaths: (roots: Roots) => Promise<string[]>;
	openDeck: (o: { contentRoot: string; id: string; scenes: SceneMetaListJson }) => Promise<{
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
	bake: (roots: Roots, input: BakeInput, build: Build) => Promise<BakeResult>;
};

const rejected = (rule: string, message: string): BakeResult => ({ ok: false, errors: [{ rule, message }] });

/** 덱을 쓰는 규칙대로 중첩 값의 -0 도 0 으로 보낸다. 원본과 범용 굽기 요청의 검사는 그대로 둔다. */
function deckForBake(deck: object): Record<string, unknown> {
	const normalize = (value: unknown): unknown => {
		if (Array.isArray(value)) return value.map(normalize);
		if (value !== null && typeof value === 'object') return deckForBake(value);
		return Object.is(value, -0) ? 0 : value;
	};
	return Object.fromEntries(Object.entries(deck).map(([key, value]) => [key, normalize(value)]));
}

/** 메타를 만든 바로 그 사본에서 장면·테마를 고른다. 원본 참조는 덱에 그대로 둔다. */
async function buildDeck(req: BuildRequestJson, args: Args, outDir: string, ports: BakePorts): Promise<BakeResult> {
	const { hubRoot, contentRoot } = req;
	return withBakeSources<BakeResult>(req, ports.listScenes, ports.themeContract, async (source) => {
		const { opened, presenter, uses } = await ports.openDeck({ contentRoot, id: args.id, scenes: source.scenes });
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
		for (const segment of deck.segments) {
			const scene = scenes.get(segment.scene);
			if (!scene) return rejected('scene-missing', `장면을 찾지 못했다: ${segment.scene}`);
			// 장면 판을 바꾸는 migrate 는 브라우저에서만 돈다. 칸이 바뀌면 굽기 전에 고른 매체가 빠질 수 있다.
			if (segment.sceneVersion !== scene.version) {
				return rejected('scene-version', `${scene.id} 장면의 덱 판(${segment.sceneVersion})과 현재 판(${scene.version})이 다르다. 구간의 props 와 sceneVersion 을 현재 판에 맞춘 뒤 다시 굽는다.`);
			}
		}
		const used = new Set(deck.segments.map((segment) => segment.scene));
		const sceneMetas = { scenes: source.scenes.scenes.filter((scene) => used.has(scene.id)) };
		const transitions = deck.segments.map((segment) => segment.enter?.kind ?? 'cut');
		const { media, aliases } = await ports.selectMedia({ hubRoot, contentRoot }, uses);
		const data = { deck: deckForBake(deck), sceneMetas, presenter, aliases };
		const entry = join(hubRoot, 'src/apps/player/baked.ts');
		const input = { entry, sceneIds: [...used], mode: args.mode, media, data, outDir };
		return ports.bake({ hubRoot, contentRoot }, input, async (requested) => {
			// 묶은 JS·CSS 로 글꼴을 줄인 뒤에야 테마 CSS 가 완성된다. 그때까지 다른 규칙과 합쳐지지 않는 자리를 둔다.
			const slot = `ph-theme-${randomUUID()}`;
			const themeSlot = `${slot}{--${slot}:0}`;
			const built = await source.build({ ...requested, themeSlot }, transitions);
			if (!built.ok || built.leftovers.length) return built;
			const [playerCss, sceneCss, extra] = built.css.split(themeSlot);
			if (sceneCss === undefined || extra !== undefined) throw new Error('묶은 CSS 에서 테마를 넣을 자리를 찾지 못했다');
			const styles = (themeCss: string) => [playerCss, themeCss, sceneCss].join('\n');
			const css = theme.css.toString('utf8');
			const urls = await ports.subsetFonts({ fonts: theme.fonts, js: built.js, css: styles(css), data });
			return { ...built, css: styles(withEmbeddedFonts(css, urls)), theme: await source.metadata(theme) };
		});
	});
}

function usage(message?: string): number {
	process.stderr.write(`${message ? message + '\n' : ''}${USAGE}\n`);
	return 2;
}

/** 매체 폴더나 그 아래 objects, 장면 뿌리 등이 링크로 체크아웃 바깥을 가리켜도 그 실제 폴더를 보호한다. */
async function protectedRoots(roots: Roots, id: string, ports: BakePorts): Promise<string[]> {
	const { hubRoot, contentRoot } = roots;
	const issue = ports.deckIdIssue(id);
	if (issue) throw new Error(`[${issue.rule}] ${issue.message}`);
	const sources = new Set([hubRoot, contentRoot, ...await ports.deckSourcePaths(contentRoot)]);
	for (const root of [hubRoot, contentRoot]) {
		const checkout = await ports.readCheckout(root);
		if (checkout !== null) sources.add(checkout.commonDir);
	}
	const paths = [
		join(hubRoot, 'src'), join(hubRoot, 'src/scenes'), join(hubRoot, 'src/themes'), join(hubRoot, 'src/apps/player'),
		join(contentRoot, 'decks'), join(contentRoot, 'scenes'), join(contentRoot, 'themes'),
		...[hubRoot, contentRoot].flatMap((root) => [join(root, 'package.json'), join(root, 'pnpm-lock.yaml')]),
		...await ports.mediaSourcePaths(roots)
	];
	for (const path of paths) {
		try {
			sources.add(await realpath(path));
		} catch (error) {
			if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
		}
	}
	return [...sources];
}

/** 허브 서버 없이도 실행한다. 내용 폴더에 걸린 링크로 부르면 그 워크트리의 덱을 쓴다. */
export async function bakeMain(
	given: readonly string[], env: NodeJS.ProcessEnv, cwd: string, moduleUrl: string, ports: BakePorts
): Promise<number> {
	const args = readArgs(given);
	if (!args) return usage();
	try {
		const self = await realpath(fileURLToPath(moduleUrl));
		const hubRoot = hubRootFrom(self);
		const linked = await realpath(join(cwd, '.hub', 'bake')).catch(() => null) === self;
		if (linked && args.content !== undefined) return usage();
		const base = linked ? cwd : (env.INIT_CWD || cwd);
		const path = args.content ? resolve(base, args.content) : linked ? cwd : join(hubRoot, 'examples/content');
		const contentRoot = await realpath(path).catch(() => null);
		if (contentRoot === null || !(await stat(contentRoot)).isDirectory()) return usage(`내용 폴더가 없다: ${path}`);
		const sources = await protectedRoots({ hubRoot, contentRoot }, args.id, ports);
		return await withBakeLock(cacheDirPath(env, cwd), sources, async (cacheDir, cache) => {
			const dir = join(cacheDir, 'result');
			const result = await buildDeck({ hubRoot, contentRoot, cacheDir }, args, dir, ports);
			if (!result.ok) {
				for (const error of result.errors) process.stderr.write(`[${error.rule}] ${error.scene ? error.scene + ': ' : ''}${error.message}\n`);
				process.stderr.write(`bake: ${args.id} 덱을 굽지 못했다\n`);
				return 1;
			}
			// openDeck 이 검증한 덱 id 만 경로에 넣는다.
			const ext = args.mode === 'inline' ? 'html' : 'zip';
			const out = args.out ? resolve(base, args.out) : join(cache, 'exports', `${args.id}.${ext}`);
			const { target, size } = await writeExport(out, cache, sources, { dir, mode: args.mode, files: result.files });
			process.stdout.write(`bake: ${target} (${size}바이트)\n`);
			return 0;
		});
	} catch (error) {
		process.stderr.write(`bake: ${args.id} 덱을 굽지 못했다: ${error instanceof Error ? error.message : String(error)}\n`);
		return 1;
	}
}
