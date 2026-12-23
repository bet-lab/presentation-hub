import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { builderInputs, repeatable, type BuildMemory, type PinnedGeneration } from './build-memory.server.ts';
import { runBuilder } from './builder-process.server.ts';
import { failureKind, openCandidateFolder, removeCandidateFolder } from './candidate-folder.server.ts';
import { extractCandidate } from './candidate-source.server.ts';
import { checkCandidateContent, manifestToDraw } from './content-check.server.ts';
import { TYPE_LINKS } from './content-link.server.ts';
import { readSource } from './scene-source.server.ts';
import type { CandidatePorts } from './ports.ts';

export type CandidateInput = {
	hubRoot: string; contentRoot: string; commit: string; testResources: boolean;
	report?: (issue: string) => void;
	reportLibrary?: (issue: string) => void;
	/** 통과 여부만 쓰는 저장 검사에만 준다. 앞선 답을 다시 쓰면 세대 폴더가 없어 게시하거나 그릴 수 없다. */
	memory?: BuildMemory;
};
type Step = 'checkout' | 'install' | 'build' | 'theme' | 'deck' | 'media' | 'type' | 'scene';
type Enter = (step: Step) => void;
type BuiltCandidate = { dir: string; contentRoot: string; generation: PinnedGeneration; commonDir: string; paths: ReadonlyMap<string, string> };
export type CheckedCandidate = {
	commit: string;
	contentRoot: string;
	commonDir: string;
	generation: PinnedGeneration & { deckDigests: ReadonlyMap<string, string> };
};

// 예제 사본처럼 tsconfig.json이 없는 경우에도 장면 작성 스킬의 설정으로 타입을 검사한다.
const defaultConfig = {
	compilerOptions: {
		target: 'ESNext', module: 'ESNext', moduleResolution: 'bundler', strict: true,
		noEmit: true, skipLibCheck: true, verbatimModuleSyntax: true, allowImportingTsExtensions: true, types: [],
		paths: {
			'@presentation-hub/scene-kit': ['./.hub/scene-kit/index.ts'],
			svelte: ['./.hub/svelte'],
			'svelte/*': ['./.hub/svelte/*']
		}
	},
	include: ['scenes/**/*.ts', 'scenes/**/*.svelte', '.hub/scene-kit/assets.d.ts']
};

async function build(
	input: CandidateInput, dir: string, readCheckout: CandidatePorts['readCheckout'], enter: Enter
): Promise<BuiltCandidate | null> {
	const { hubRoot, commit, memory } = input;
	const checkout = await readCheckout(input.contentRoot);
	if (!checkout || checkout.commonDir === (await readCheckout(hubRoot))?.commonDir) return null;
	const contentRoot = join(dir, 'content');
	const paths = await extractCandidate(input.contentRoot, commit, contentRoot, input.testResources);
	if (!paths) return null;
	const candidate = { dir, contentRoot, commonDir: checkout.commonDir, paths };
	const inputs = () => memory ? builderInputs(hubRoot, paths).catch(() => null) : null;
	const key = await inputs();
	if (key && memory?.last?.key === key) return { ...candidate, generation: memory.last.generation };

	// 감시·게시를 시작하지 않는다. 처음부터 빈 설치 폴더와 캐시에 이 커밋의 잠금 파일로 빌드한다.
	const roots = { hubRoot, contentRoot };
	enter('build');
	const { reply, lingering } = await runBuilder(
		{ ...roots, cacheDir: join(dir, 'cache'), isolatedInstall: true },
		{ builderJs: join(hubRoot, 'build/builder.js'), timeoutMs: 120_000 }
	);
	if (lingering) await lingering.gone();
	if (!reply.ok) {
		if (reply.errors.some(({ rule }) => rule === 'install-failed')) enter('install');
		for (const e of reply.errors) input.report?.(`[${e.rule}]${e.scene ? ' ' + e.scene : ''} ${e.message}`);
		return null;
	}
	if (!reply.sourcePins) return null;
	const generation = { ...reply, sourcePins: reply.sourcePins };
	// 빌드하는 동안 허브의 파일이 바뀌었으면 어느 판의 답인지 알 수 없다.
	if (memory && key && await repeatable(generation, contentRoot) && await inputs() === key) memory.last = { key, generation };
	return { ...candidate, generation };
}

/** 내용을 검사하기 전에 실패했다. 기기의 문제인지 가릴 수 있게 오류의 종류를 서버에 남긴다. */
function unprepared(error: unknown): null {
	console.warn('[content-landing] candidate failed: ' + failureKind(error));
	return null;
}

/** 목록 조회는 미완성 덱이 있거나 테마 일부가 거절된 세대도 읽는다. 사본은 콜백 안에서만 쓴다. */
export async function withBuiltCandidate<T>(
	input: CandidateInput, readCheckout: CandidatePorts['readCheckout'], use: (built: BuiltCandidate) => Promise<T>,
	enter: Enter = () => undefined
): Promise<T | null> {
	const dir = await openCandidateFolder().catch(unprepared);
	if (!dir) return null;
	try {
		const built = await build(input, dir, readCheckout, enter).catch(unprepared);
		return built ? await use(built) : null;
	} finally {
		await removeCandidateFolder(dir);
	}
}

async function inspect(
	{ hubRoot, reportLibrary }: CandidateInput, built: BuiltCandidate, ports: CandidatePorts, enter: Enter
): Promise<string[] | ReadonlyMap<string, string>> {
	const { dir, contentRoot, generation, commonDir, paths } = built;
	enter('theme');
	if (generation.themeErrors.length) return generation.themeErrors.map((e) => `[${e.rule}] 테마 ${e.theme} ${e.message}`);
	enter('deck');
	const listed = await ports.listDecks(contentRoot, { ...generation, manifest: manifestToDraw(generation.manifest) });
	if (listed.unreadable.length) return listed.unreadable.map(({ id }) => `덱 ${id}의 deck.json을 확인하세요.`);
	const missing = listed.decks.filter((deck) => !Object.hasOwn(generation.manifest.themes, deck.theme));
	if (missing.length) return missing.map(({ id, theme }) => `덱 ${id}의 테마 ${theme}를 찾을 수 없습니다.`);
	// 목록이 건너뛰는 잘못된 폴더 이름의 deck.json도 검사 성공으로 치지 않는다.
	const decks = new Set(listed.decks.map(({ id }) => 'decks/' + id + '/deck.json'));
	const deckDigests = new Map<string, string>();
	for (const { id } of listed.decks) {
		deckDigests.set(id, (await readSource(join(contentRoot, 'decks', id, 'deck.json'))).digest);
	}
	for (const path of paths.keys()) {
		if (path.startsWith('decks/') && path.endsWith('/deck.json') && !decks.has(path)) return [`덱 경로를 확인하세요. ${path}`];
	}

	enter('type');
	await mkdir(join(contentRoot, '.hub'));
	for (const link of TYPE_LINKS) await symlink(join(hubRoot, link.target), join(contentRoot, link.at));
	if (!paths.has('tsconfig.json')) await writeFile(join(contentRoot, 'tsconfig.json'), JSON.stringify(defaultConfig), { flag: 'wx' });
	// 빌더와 마찬가지로 사본의 실행 가능한 Svelte/Vite 설정을 불러오지 않는다.
	const config = join(dir, 'svelte.config.mjs');
	await writeFile(config, 'export default {};\n');
	const issues = await checkCandidateContent({ hubRoot, contentRoot }, generation, config, {
		listScenes: ports.listScenes, reportLibrary,
		checkMedia: (o) => ports.checkMedia(o, commonDir),
		checkScenes: (o) => ports.checkScenes(o, commonDir)
	}, enter);
	return issues ?? deckDigests;
}

/** 검사 실패와 게시 실패를 구분한다. use가 던지면 사본을 치운 뒤 호출자가 그 오류를 받는다. */
export async function withCheckedCandidate(
	input: CandidateInput, ports: CandidatePorts, use: (candidate: CheckedCandidate) => Promise<void>
): Promise<boolean> {
	const pinned = { ...input };
	let step: Step = 'checkout';
	const enter: Enter = (next) => { step = next; };
	const result = await withBuiltCandidate(pinned, ports.readCheckout, async (built) => {
		const checked = await inspect(pinned, built, ports, enter).catch(() => ['내용 검사를 마치지 못했습니다.']);
		if (Array.isArray(checked)) {
			for (const issue of checked) pinned.report?.(issue);
			return false;
		}
		const { contentRoot, generation, commonDir } = built;
		await use({ commit: pinned.commit, contentRoot, generation: { ...generation, deckDigests: checked }, commonDir });
		return true;
	}, enter);
	// 상세 진단은 같은 기기의 명령에만 돌려준다. 서버에는 검사 단계만 기록한다.
	if (!result) console.warn('[content-landing] validation failed: ' + step);
	return result === true;
}
