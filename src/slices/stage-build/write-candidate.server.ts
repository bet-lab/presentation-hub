import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runBuilder } from './builder-process.server.ts';
import { extractCandidate } from './candidate-source.server.ts';
import { checkCandidateContent, manifestToDraw } from './content-check.server.ts';
import { TYPE_LINKS } from './content-link.server.ts';
import type { BuiltGenerationJson } from './generation.wire.ts';
import type { CandidatePorts } from './ports.ts';

export type CandidateInput = {
	hubRoot: string; contentRoot: string; commit: string; testResources: boolean;
	report?: (issue: string) => void;
	reportLibrary?: (issue: string) => void;
};
export type CheckedCandidate = { commit: string; contentRoot: string; generation: BuiltGenerationJson; commonDir: string };
type BuiltCandidate = { dir: string; contentRoot: string; generation: BuiltGenerationJson; commonDir: string; paths: Set<string> };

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

async function build(input: CandidateInput, dir: string, readCheckout: CandidatePorts['readCheckout']): Promise<BuiltCandidate | null> {
	const { hubRoot, commit } = input;
	const checkout = await readCheckout(input.contentRoot);
	if (!checkout || checkout.commonDir === (await readCheckout(hubRoot))?.commonDir) return null;
	const contentRoot = join(dir, 'content');
	const paths = await extractCandidate(input.contentRoot, commit, contentRoot, input.testResources);
	if (!paths) return null;

	// 감시·게시를 시작하지 않는다. 처음부터 빈 설치 폴더와 캐시에 이 커밋의 잠금 파일로 빌드한다.
	const roots = { hubRoot, contentRoot };
	const { reply, lingering } = await runBuilder(
		{ ...roots, cacheDir: join(dir, 'cache'), isolatedInstall: true },
		{ builderJs: join(hubRoot, 'build/builder.js'), timeoutMs: 120_000 }
	);
	if (lingering) await lingering.gone();
	if (!reply.ok) {
		for (const e of reply.errors) input.report?.(`[${e.rule}]${e.scene ? ' ' + e.scene : ''} ${e.message}`);
		return null;
	}
	return { dir, contentRoot, generation: reply, commonDir: checkout.commonDir, paths };
}

/** 목록 조회는 미완성 덱이 있거나 테마 일부가 거절된 세대도 읽는다. 사본은 콜백 안에서만 쓴다. */
export async function withBuiltCandidate<T>(
	input: CandidateInput, readCheckout: CandidatePorts['readCheckout'], use: (built: BuiltCandidate) => Promise<T>
): Promise<T | null> {
	const dir = await mkdtemp(join(await realpath(tmpdir()), 'ph-write-'));
	try {
		const built = await build(input, dir, readCheckout).catch(() => null);
		return built ? await use(built) : null;
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

async function inspect({ hubRoot, reportLibrary }: CandidateInput, built: BuiltCandidate, ports: CandidatePorts): Promise<string[] | null> {
	const { dir, contentRoot, generation, commonDir, paths } = built;
	if (generation.themeErrors.length) return generation.themeErrors.map((e) => `[${e.rule}] 테마 ${e.theme} ${e.message}`);
	const listed = await ports.listDecks(contentRoot, { ...generation, manifest: manifestToDraw(generation.manifest) });
	if (listed.unreadable.length) return listed.unreadable.map(({ id }) => `덱 ${id}의 deck.json을 확인하세요.`);
	const missing = listed.decks.filter((deck) => !Object.hasOwn(generation.manifest.themes, deck.theme));
	if (missing.length) return missing.map(({ id, theme }) => `덱 ${id}의 테마 ${theme}를 찾을 수 없습니다.`);
	// 목록이 건너뛰는 잘못된 폴더 이름의 deck.json도 검사 성공으로 치지 않는다.
	const decks = new Set(listed.decks.map(({ id }) => 'decks/' + id + '/deck.json'));
	for (const path of paths) {
		if (path.startsWith('decks/') && path.endsWith('/deck.json') && !decks.has(path)) return [`덱 경로를 확인하세요. ${path}`];
	}

	await mkdir(join(contentRoot, '.hub'));
	for (const link of TYPE_LINKS) await symlink(join(hubRoot, link.target), join(contentRoot, link.at));
	if (!paths.has('tsconfig.json')) await writeFile(join(contentRoot, 'tsconfig.json'), JSON.stringify(defaultConfig), { flag: 'wx' });
	// 빌더와 마찬가지로 사본의 실행 가능한 Svelte/Vite 설정을 불러오지 않는다.
	const config = join(dir, 'svelte.config.mjs');
	await writeFile(config, 'export default {};\n');
	return checkCandidateContent({ hubRoot, contentRoot }, generation, config, {
		listScenes: ports.listScenes, reportLibrary,
		checkMedia: (o) => ports.checkMedia(o, commonDir),
		checkScenes: (o) => ports.checkScenes(o, commonDir)
	});
}

/** 검사 실패와 게시 실패를 구분한다. use가 던지면 사본을 치운 뒤 호출자가 그 오류를 받는다. */
export async function withCheckedCandidate(
	input: CandidateInput, ports: CandidatePorts, use: (candidate: CheckedCandidate) => Promise<void>
): Promise<boolean> {
	const pinned = { ...input };
	const result = await withBuiltCandidate(pinned, ports.readCheckout, async (built) => {
		const issues = await inspect(pinned, built, ports).catch(() => ['내용 검사를 마치지 못했습니다.']);
		if (issues !== null) {
			for (const issue of issues) pinned.report?.(issue);
			return false;
		}
		const { contentRoot, generation, commonDir } = built;
		await use({ commit: pinned.commit, contentRoot, generation, commonDir });
		return true;
	});
	return result === true;
}
