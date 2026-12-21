import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runBuilder } from './builder-process.server.ts';
import { extractCandidate } from './candidate-source.server.ts';
import { checkCandidateContent, manifestToDraw } from './content-check.server.ts';
import { TYPE_LINKS } from './content-link.server.ts';
import { readSource } from './scene-source.server.ts';
import type { BuiltGenerationJson, SourcePinJson } from './generation.wire.ts';
import type { CandidatePorts } from './ports.ts';

export type CandidateInput = { hubRoot: string; contentRoot: string; commit: string; testResources: boolean };
export type CheckedCandidate = {
	commit: string;
	contentRoot: string;
	generation: BuiltGenerationJson & { sourcePins: SourcePinJson[]; deckDigests: ReadonlyMap<string, string> };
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

type Step = 'checkout' | 'install' | 'build' | 'theme' | 'deck' | 'media' | 'type' | 'scene';

async function inspect(
	input: CandidateInput, dir: string, ports: CandidatePorts, enter: (step: Step) => void
): Promise<CheckedCandidate | null> {
	const { hubRoot, commit } = input;
	const checkout = await ports.readCheckout(input.contentRoot);
	if (!checkout || checkout.commonDir === (await ports.readCheckout(hubRoot))?.commonDir) return null;
	const contentRoot = join(dir, 'content');
	const paths = await extractCandidate(input.contentRoot, commit, contentRoot, input.testResources);
	if (!paths) return null;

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
		return null;
	}
	if (!reply.sourcePins) return null;
	if (reply.themeErrors.length) {
		enter('theme');
		return null;
	}
	enter('deck');
	const listed = await ports.listDecks(contentRoot, { ...reply, manifest: manifestToDraw(reply.manifest) });
	if (listed.unreadable.length || listed.decks.some((deck) => !Object.hasOwn(reply.manifest.themes, deck.theme))) return null;
	// 목록이 건너뛰는 잘못된 폴더 이름의 deck.json도 검사 성공으로 치지 않는다.
	const decks = new Set(listed.decks.map(({ id }) => 'decks/' + id + '/deck.json'));
	const deckDigests = new Map<string, string>();
	for (const { id } of listed.decks) {
		deckDigests.set(id, (await readSource(join(contentRoot, 'decks', id, 'deck.json'))).digest);
	}
	for (const path of paths) {
		if (path.startsWith('decks/') && path.endsWith('/deck.json') && !decks.has(path)) return null;
	}

	enter('type');
	await mkdir(join(contentRoot, '.hub'));
	for (const link of TYPE_LINKS) await symlink(join(hubRoot, link.target), join(contentRoot, link.at));
	if (!paths.has('tsconfig.json')) await writeFile(join(contentRoot, 'tsconfig.json'), JSON.stringify(defaultConfig), { flag: 'wx' });
	// 빌더와 마찬가지로 사본의 실행 가능한 Svelte/Vite 설정을 불러오지 않는다.
	const config = join(dir, 'svelte.config.mjs');
	await writeFile(config, 'export default {};\n');
	const passed = await checkCandidateContent(roots, reply, config, {
		listScenes: ports.listScenes,
		checkMedia: (o) => ports.checkMedia(o, checkout.commonDir),
		checkScenes: (o) => ports.checkScenes(o, checkout.commonDir)
	}, enter);
	return passed ? { commit, contentRoot, generation: { ...reply, sourcePins: reply.sourcePins, deckDigests } } : null;
}

/** 검사 실패와 게시 실패를 구분한다. use가 던지면 사본을 치운 뒤 호출자가 그 오류를 받는다. */
export async function withCheckedCandidate(
	input: CandidateInput, ports: CandidatePorts, use: (candidate: CheckedCandidate) => Promise<void>
): Promise<boolean> {
	let step: Step = 'checkout';
	// 단계만 기록한다. 경로·커밋·후보 내용이나 하위 프로세스의 원문은 서버에도 남기지 않는다.
	const reject = () => {
		console.warn('[content-landing] validation failed: ' + step);
		return false;
	};
	const dir = await realpath(tmpdir()).then((root) => mkdtemp(join(root, 'ph-write-'))).catch(() => null);
	if (!dir) return reject();
	try {
		const checked = await inspect(input, dir, ports, (next) => { step = next; }).catch(() => null);
		if (!checked) return reject();
		await use(checked);
		return true;
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}
