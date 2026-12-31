import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { constants } from 'node:os';
import { join } from 'node:path';
import { addLap, lap, lapNote } from '../../platform/laps.server.ts';
import {
	builderInputs, committedFiles, isContained, lockedPackages, needsNoFolder, othersBuild, recall, remember, rememberContained, sameInputs,
	sharedBuild,
	type BuildMemory, type PinnedGeneration, type RememberedAnswer
} from './build-memory.server.ts';
import { machineTrouble } from './machine-trouble.server.ts';
import { interruptionMessage, runBuilder } from './builder-process.server.ts';
import { failureKind, openCandidateFolder, removeCandidateFolder } from './candidate-folder.server.ts';
import { isMediaMetadata, listCandidate, pathsOf, plainMedia, writeCandidate } from './candidate-source.server.ts';
import { checkCandidateContent, manifestToDraw } from './content-check.server.ts';
import { TYPE_LINKS } from './content-link.server.ts';
import { deckIssueLines, placeOf } from './deck-check.wire.ts';
import { keepAnswer, readAnswers } from './kept-answers.server.ts';
import { pinOf, type FailedPinJson } from './pinned-scene.values.ts';
import { pinsOf } from './pinned-scene.wire.ts';
import {
	inHubScenes, lackingPins, listedFiles, neededPins, readPinFiles, strayCommits, type NeededPin, type PinFile
} from './pinned-scenes.server.ts';
import { sceneMetasOf } from './generation.wire.ts';
import { TrackedPath } from './generation.values.ts';
import { readSource } from './scene-source.server.ts';
import { plainNames, typesStayInScenes } from './type-inputs.server.ts';
import type { CandidatePorts, CommittedMediaJson, ContentIssueJson, SceneCheckInputJson } from './ports.ts';

export type CandidateInput = {
	hubRoot: string; contentRoot: string; commit: string; testResources: boolean;
	/**
	 * brief는 실험 밖으로 전해도 되는 줄이다. 빌더가 낸 글에는 소스가 섞일 수 있어 규칙과 장면·테마 이름까지만 담는다.
	 * deck은 그 줄의 문제가 있는 덱이다. 덱을 읽다가 걸렸는데 어느 덱인지 모르면 null이고, 덱의 버전과 무관하면 없다.
	 */
	report?: (issue: string, brief: string, deck?: string | null, failure?: ContentIssueJson['failure']) => void;
	reportLibrary?: (issue: string) => void;
	/** 검사가 끝나지 않았을 때만 알려 준다. 내용에 대한 거절은 report로만 보낸다. */
	interrupted?: (message: string) => void;
	/** 이 커밋을 받을 쪽이 이미 가진 판. 주면 그 판에서 달라진 것만 타입을 검사하고 그린다. 없으면 모두 본다. */
	base?: string;
	/** 허브가 켜져 있는 동안 함께 쓰는 빌더의 답. */
	memory?: BuildMemory;
	/** 통과한 그림의 기록과 빌더의 답을 두는 허브의 캐시 폴더. 없으면 읽지도 남기지도 않는다. */
	cacheDir?: string;
	/** 오면 도는 빌더를 끝내고 검사를 그만둔다. */
	signal?: AbortSignal;
	/** 미리 만드는 답 때문에 첫 화면의 빌더가 밀리지 않게 한다. */
	priority?: number;
};
type Step = 'checkout' | 'install' | 'build' | 'theme' | 'deck' | 'media' | 'type' | 'scene';
type Enter = (step: Step) => void;
type BuiltCandidate = {
	dir: string; contentRoot: string; commonDir: string; paths: ReadonlyMap<string, string>;
	/** 기억한 답이면 세대 폴더가 없어 dir이 null이다. 그리거나 게시할 수 없다. */
	generation: RememberedAnswer & { dir: string | null };
	/** 빌더와 타입 검사가 읽는 파일이 앞 판과 모두 같다. */
	unchanged: boolean;
	/** 커밋에 묶은 장면을 적은 덱과 라이브러리. */
	pinned: PinFile[];
	/** 사본에 쓰지 않은 매체의 메타와 관계 파일. 모두 썼으면 없다. */
	media?: CommittedMediaJson[];
};
/** 검사한 덱에서 장면을 찾지 못한 활성 구간. 번호는 합친 결과의 차례다. */
type MissingSlide = { deck: string; segment: string; number: number; scene: string };
/** 사본을 지우기 전에 쓸 검사 결과. */
export type CheckedCandidate = {
	/** 실험 반영에서만 호출한다. 두 입력에 이미 있던 누락은 빼고, 대조할 수 없는 입력은 따로 알린다. */
	newMissing(live: string, source: string): Promise<{ slides: MissingSlide[]; incomplete: boolean }>;
	commit: string;
	contentRoot: string;
	commonDir: string;
	generation: PinnedGeneration & { deckDigests: ReadonlyMap<string, string> };
	/** 커밋에 묶었지만 짓지 못한 장면과 까닭. 덱에 적은 버전 가운데 지금 그릴 수 없는 것이다. */
	failedPins: readonly FailedPinJson[];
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

/** 앞 판의 검사를 이어 쓸 수 없는 까닭. 이어 쓸 수 있으면 null이다. */
type Changed = 'no-base' | 'files' | 'packages' | 'types-outside' | 'unreadable' | null;

/** 빌더와 타입 검사가 읽는 파일이 앞 판과 다른가. 앞 판을 읽지 못하면 달라진 것으로 본다. */
async function changedSince(input: CandidateInput, paths: ReadonlyMap<string, string>): Promise<Changed> {
	if (!input.base) return 'no-base';
	return committedFiles(input.contentRoot, input.base)
		.then(({ files }) => sameInputs(files, paths) ? null : 'files', () => 'unreadable');
}

/** 그 파일들이 덱이나 매체처럼 견주지 않은 파일까지 읽는가. */
async function readsOutside(contentRoot: string, paths: ReadonlyMap<string, string>): Promise<Changed> {
	try {
		if (!await lockedPackages(contentRoot)) return 'packages';
		return await typesStayInScenes(contentRoot, paths) ? null : 'types-outside';
	} catch {
		return 'unreadable';
	}
}

/** 요청의 대상을 찾을 때는 장면의 폴더를 연다. 요청이 없으면 빌더와 타입 검사 말고는 열지 않는다. */
const REQUEST = /^(?:library|decks\/[^/]+)\/requests\//i;
const isScene = (path: string) => path.startsWith('scenes/');

/** 커밋의 목록에서 scenes/ 아래의 파일과 그 객체 이름. 후보에는 링크가 없다. */
const sceneBlobs = (paths: ReadonlyMap<string, string>) => new Map([...paths].flatMap(([path, entry]): [string, string][] =>
	path.startsWith('scenes/') && TrackedPath.parse('content', path) ? [[path.slice('scenes/'.length), entry.split(' ')[1]]] : []));

const deckIssues = (deck: string, errors: Parameters<typeof deckIssueLines>[1]): ContentIssueJson[] =>
	deckIssueLines(deck, errors).map((line, index) => {
		const error = errors[index];
		const segment = placeOf(error.path).segment;
		return { line, deck, failure: { rule: error.rule, slide: segment === null ? null : segment + 1 } };
	});

/** 묶은 장면의 커밋이 이 커밋의 이력에 없으면, 그것을 적은 덱의 구간이나 라이브러리의 자리마다 알린다. */
async function strayPins(repository: string, head: string, files: readonly PinFile[]): Promise<ContentIssueJson[]> {
	const stray = await strayCommits(repository, head, files);
	return files.flatMap(({ file, uses }) => {
		const errors = uses.flatMap(({ name, path }) => {
			const commit = pinOf(name)?.commit;
			if (commit === undefined || !stray.has(commit)) return [];
			const message = `컴포넌트의 커밋 ${commit.slice(0, 12)} 이 이 내용의 이력에 없습니다. 그 커밋을 먼저 합치거나 다른 버전을 고르세요.`;
			return [{ rule: 'pin-stray', path, message }];
		});
		const deck = /^decks\/([^/]+)\/deck\.json$/.exec(file)?.[1];
		return deck === undefined ? errors.map(({ path, message }) => ({ line: `${file}#${path} · ${message}` })) : deckIssues(deck, errors);
	});
}

/** answerOnly는 통과 여부만 쓰는 저장 검사가 준다. 이때만 폴더 없이 기억한 답을 돌려줄 수 있다. */
async function build(
	input: CandidateInput, dir: string, readCheckout: CandidatePorts['readCheckout'], enter: Enter, answerOnly: boolean
): Promise<BuiltCandidate | null> {
	const { hubRoot, commit, memory } = input;
	const [checkout, hub] = await Promise.all([readCheckout(input.contentRoot), readCheckout(hubRoot)]);
	if (!checkout) return unprepared(input, null);
	if (checkout.commonDir === hub?.commonDir) return null;
	const contentRoot = join(dir, 'content');
	// 최종본은 크고, 여기서 도는 검사가 모두 열지 않는다.
	const files = await listCandidate(input.contentRoot, commit, input.testResources, (path) => !path.startsWith('finals/'));
	if (!files) return null;
	const paths = pathsOf(files);
	const inputs = () => memory ? builderInputs(hubRoot, paths).catch(() => null) : null;
	// 서로의 답을 쓰지 않는 둘을 함께 읽는다.
	const [first, since] = await Promise.allSettled([inputs(), changedSince(input, paths)]);
	if (since.status === 'rejected') throw since.reason;
	const key = first.status === 'fulfilled' ? first.value : null;
	let changed = since.value;
	// 앞서 확인한 입력 그대로이면 빌더와 타입 검사가 돌지 않는다. 그 둘만 여는 장면은 읽어 보기만 하고, 매체의 메타는 메모리에 둔다.
	const light = answerOnly && changed === null && !!memory && !!key && isContained(memory, key) && plainNames(paths);
	const noScenes = light && !files.some(({ path }) => REQUEST.test(path));
	const noMedia = light && plainMedia(paths);
	const unwritten = (path: string) => (noScenes && isScene(path)) || (noMedia && isMediaMetadata(path));
	const media = await writeCandidate(input.contentRoot, files, contentRoot, unwritten).catch((error) => {
		// 커밋에 든 이름끼리 겹치거나 파일 시스템이 그 이름을 받을 수 없다. 임시 폴더 자체의 실패와 구별한다.
		if (['EEXIST', 'ENAMETOOLONG', 'ENOTDIR', 'EISDIR', 'EINVAL', 'EILSEQ'].includes(failureKind(error))) return null;
		throw error;
	});
	if (!media) return null;
	if (!light) changed ??= await readsOutside(contentRoot, paths);
	const unchanged = changed === null;
	if (unchanged && memory && key) rememberContained(memory, key);
	const pinned = await readPinFiles(contentRoot);
	// 사본에는 Git 이 없다. 묶은 장면은 사본을 뜬 저장소에서 꺼낸다.
	const pins = pinsOf(input.contentRoot, pinned.flatMap(({ uses }) => uses));
	const candidate = { dir, contentRoot, commonDir: checkout.commonDir, paths, unchanged, pinned };
	// 답을 찾는 동안 시간을 쓰는 두 일을 checkout 안에서 따로 잰다. 허브를 다시 켠 뒤의 느린 저장이 어느 쪽 때문인지 가른다.
	const needed = () => lap('pins', () => neededPins(pins, listedFiles(sceneBlobs(paths)), inHubScenes(hubRoot)));
	if (answerOnly && key && memory) {
		const pinsNeeded = await needed();
		let known = await answered(memory, key, pinsNeeded, input.cacheDir);
		// 같은 입력의 빌드가 이미 돌고 있으면 하나 더 띄우지 않고 그 답을 기다린다. 묶은 장면이 늘면 확인한 입력이어도 빌드하므로 남겨 둔
		// 파일을 마저 쓰고 다시 본다. 도는 빌드가 없다고 본 뒤에는 쉬지 않고 빌드를 시작한다.
		for (let whole = false; !known;) {
			const running = othersBuild(memory, key, input.signal);
			if (running) await lap('other-build', () => running);
			else if (whole) break;
			else {
				if (!await writeCandidate(input.contentRoot, files.filter(({ path }) => unwritten(path)), contentRoot)) return null;
				whole = true;
			}
			if (input.signal?.aborted) return null;
			known = recall(memory, key, pinsNeeded);
		}
		if (known && (unchanged || await needsNoFolder(known, contentRoot))) {
			return { ...candidate, ...(noMedia && { media }), generation: { ...known, dir: null } };
		}
	}

	// 감시·게시를 시작하지 않는다. 처음부터 빈 설치 폴더와 캐시에 이 커밋의 잠금 파일로 빌드한다.
	const roots = { hubRoot, contentRoot };
	enter('build');
	if (answerOnly) lapNote('rebuilt: ' + (changed ?? 'no-answer'));
	const run = async (): Promise<PinnedGeneration | null> => {
		const { reply, lingering } = await runBuilder(
			{ ...roots, cacheDir: join(dir, 'cache'), isolatedInstall: true, pins },
			{ builderJs: join(hubRoot, 'build/builder.js'), timeoutMs: 120_000, signal: input.signal, priority: input.priority }
		);
		if (lingering) await lingering.gone(input.signal);
		if (!reply.ok) {
			if (reply.interrupted) {
				console.warn('[content-landing] builder interrupted: ' + reply.interrupted);
				input.interrupted?.(interruptionMessage(reply.interrupted));
				return null;
			}
			if (reply.errors.some(({ rule }) => rule === 'install-failed')) enter('install');
			for (const e of reply.errors) {
				const brief = `[${e.rule}]${e.scene ? ' ' + e.scene : ''}`;
				input.report?.(`${brief} ${e.message}`, brief);
			}
			return null;
		}
		if (!reply.sourcePins) {
			input.interrupted?.(interruptionMessage('process'));
			return null;
		}
		const generation = { ...reply, sourcePins: reply.sourcePins };
		// 빌드하는 동안 허브의 파일이 바뀌었으면 어느 판의 답인지 알 수 없다.
		if (memory && key && await lockedPackages(contentRoot) && await inputs() === key) {
			remember(memory, key, generation);
			await keepAnswer(input.cacheDir, key, generation);
		}
		return generation;
	};
	// 반영은 게시할 사본이 필요하다. 저장이 그 빌드를 기다리거나 반영의 실패에 묶이지 않게 한다.
	const generation = await (answerOnly && memory && key ? sharedBuild(memory, key, run) : run());
	return generation && { ...candidate, generation };
}

/** 기억한 답에 없으면 캐시에 남긴 답에서 찾는다. 맞는 답 하나만 기억해 다른 답을 밀어내지 않는다. */
async function answered(
	memory: BuildMemory, key: string, needed: readonly NeededPin[], cacheDir: string | undefined
): Promise<RememberedAnswer | undefined> {
	const known = recall(memory, key, needed);
	if (known) return known;
	const kept = (await readAnswers(cacheDir, key)).findLast(({ manifest }) => lackingPins(manifest, needed).length === 0);
	if (kept) remember(memory, key, kept);
	return recall(memory, key, needed);
}

/** 내용을 검사하기 전에 실패했다. 기기의 문제인지 가릴 수 있게 오류의 종류를 서버에 남긴다. */
function unprepared(input: CandidateInput, error: unknown): null {
	input.interrupted?.(machineTrouble(error)
		? interruptionMessage('resources') : '검사 사본을 준비하지 못했습니다. 잠시 뒤 다시 시도하세요.');
	console.warn('[content-landing] candidate failed: ' + failureKind(error));
	return null;
}

/**
 * 앞 판에 이미 있는 장면과 테마의 목록. 작업 트리나 라이브의 세대에는 아직 커밋하지 않은 외부 수정이 섞이므로
 * 커밋한 트리를 따로 빌드한다. 읽거나 빌드하지 못하면 null이고, 그때는 후보의 장면을 빠짐없이 그린다.
 */
export async function baseManifest(
	{ hubRoot, contentRoot, testResources, base, memory }: CandidateInput, readCheckout: CandidatePorts['readCheckout']
): Promise<SceneCheckInputJson['manifest'] | null> {
	if (!base) return null;
	try {
		const { commit, files } = await committedFiles(contentRoot, base);
		const known = memory && recall(memory, await builderInputs(hubRoot, files));
		if (known) return manifestToDraw(known);
		return await withBuiltCandidate(
			{ hubRoot, contentRoot, commit, testResources, memory }, readCheckout,
			async ({ generation }) => manifestToDraw(generation)
		);
	} catch {
		return null;
	}
}

/** 목록 조회는 미완성 덱이 있거나 테마 일부가 거절된 세대도 읽는다. 사본은 콜백 안에서만 쓴다. */
export async function withBuiltCandidate<T>(
	input: CandidateInput, readCheckout: CandidatePorts['readCheckout'], use: (built: BuiltCandidate) => Promise<T>,
	enter: Enter = () => undefined, answerOnly = false
): Promise<T | null> {
	const dir = await openCandidateFolder().catch((error) => unprepared(input, error));
	if (!dir) return null;
	try {
		const built = await build(input, dir, readCheckout, enter, answerOnly).catch((error) => unprepared(input, error));
		return built ? await use(built) : null;
	} finally {
		await removeCandidateFolder(dir);
	}
}

/** 목록에서 그릴 수 없는 활성 구간만 모은다. 저장을 거절하는 검사 오류와 분리한다. */
function missingSlides(list: Awaited<ReturnType<CandidatePorts['listDecks']>>): MissingSlide[] {
	return list.decks.flatMap(({ id, missing }) => (missing ?? []).map((slide) => ({ deck: id, ...slide })));
}

/** 경고가 있을 때만 두 커밋의 세대와 그 커밋의 덱을 함께 연다. 감시 중인 작업 트리는 읽지 않는다. */
async function newMissing(
	input: CandidateInput, ports: CandidatePorts, slides: MissingSlide[], live: string, source: string
) {
	let incomplete = false;
	for (const commit of [live, source]) {
		if (!slides.length || commit === input.commit) return { slides: [], incomplete: false };
		const before = await withBuiltCandidate({ ...input, commit, base: commit, report: undefined, interrupted: undefined }, ports.readCheckout,
			({ contentRoot, generation }) => ports.listDecks(contentRoot, { manifest: manifestToDraw(generation) }), undefined, true);
		if (!before) {
			incomplete = true;
			continue;
		}
		const keys = new Set(missingSlides(before).map(missingKey));
		slides = slides.filter((slide) => !keys.has(missingKey(slide)));
		if (before.unreadable.some(({ id }) => slides.some(({ deck }) => deck === id))) incomplete = true;
	}
	return { slides, incomplete };
}

/** 장을 옮겨도 같은 누락이다. 다른 덱이나 다른 장에서 같은 컴포넌트를 쓰는 것은 별개다. */
const missingKey = ({ deck, segment, scene }: MissingSlide) => JSON.stringify([deck, segment, scene]);

/** 덱 검사에 성공하면 게시에 쓸 원문 다이제스트와 경고를 함께 준다. */
async function inspect(
	input: CandidateInput, built: BuiltCandidate, ports: CandidatePorts, enter: Enter
): Promise<ContentIssueJson[] | { deckDigests: ReadonlyMap<string, string>; missing: MissingSlide[] }> {
	const { hubRoot, reportLibrary } = input;
	const { dir, contentRoot, generation, commonDir, paths, unchanged, pinned, media } = built;
	enter('theme');
	if (generation.themeErrors.length) {
		ports.themeFailure?.(generation.themeErrors[0].theme);
		return generation.themeErrors.map((e) => {
			const brief = `[${e.rule}] 테마 ${e.theme}`;
			return { line: `${brief} ${e.message}`, brief };
		});
	}
	enter('deck');
	const listed = await ports.listDecks(contentRoot, { ...generation, manifest: manifestToDraw(generation) });
	if (listed.unreadable.length) return listed.unreadable.flatMap(({ id, errors }) => deckIssues(id, errors));
	const stray = await strayPins(input.contentRoot, input.commit, pinned);
	if (stray.length) return stray;
	const missing = listed.decks.filter((deck) => !Object.hasOwn(generation.manifest.themes, deck.theme));
	if (missing.length) return missing.map(({ id, theme }) => ({
		line: `덱 ${id}의 테마 ${theme}를 찾을 수 없습니다.`, deck: id, failure: { rule: 'theme-missing', slide: null }
	}));
	// 목록이 건너뛰는 잘못된 폴더 이름의 deck.json도 검사 성공으로 치지 않는다.
	const decks = new Set(listed.decks.map(({ id }) => 'decks/' + id + '/deck.json'));
	const deckDigests = new Map<string, string>();
	for (const { id } of listed.decks) {
		deckDigests.set(id, (await readSource(join(contentRoot, 'decks', id, 'deck.json'))).digest);
	}
	for (const path of paths.keys()) {
		if (path.startsWith('decks/') && path.endsWith('/deck.json') && !decks.has(path)) return [{ line: `덱 경로를 확인하세요. ${path}` }];
	}

	// 빌더와 마찬가지로 사본의 실행 가능한 Svelte/Vite 설정을 불러오지 않는다.
	const config = join(dir, 'svelte.config.mjs');
	if (!unchanged) {
		enter('type');
		await mkdir(join(contentRoot, '.hub'));
		for (const link of TYPE_LINKS) await symlink(join(hubRoot, link.target), join(contentRoot, link.at));
		if (!paths.has('tsconfig.json')) await writeFile(join(contentRoot, 'tsconfig.json'), JSON.stringify(defaultConfig), { flag: 'wx' });
		await writeFile(config, 'export default {};\n');
	}
	const issues = await checkCandidateContent({ hubRoot, contentRoot }, generation, unchanged ? null : config, {
		listScenes: ports.listScenes, reportLibrary,
		checkMedia: (o) => ports.checkMedia(o, commonDir, media),
		checkScenes: (o) => ports.checkScenes(o, commonDir)
	}, enter);
	return issues ?? { deckDigests, missing: missingSlides(listed) };
}

/** 거절 사유를 보고하거나, 사본을 치우기 전에 검사 결과를 한 번 넘긴다. */
async function checked<T>(
	input: CandidateInput, ports: CandidatePorts, answerOnly: boolean,
	use: (built: BuiltCandidate, decks: { deckDigests: ReadonlyMap<string, string>; missing: MissingSlide[] }) => Promise<T>
): Promise<T | null> {
	let interrupted = false;
	const pinned = { ...input, interrupted: (message: string) => {
		interrupted = true;
		input.interrupted?.(message);
	} };
	let step: Step = 'checkout';
	let since = performance.now();
	const enter: Enter = (next) => {
		const now = performance.now();
		addLap(step, now - since);
		since = now;
		step = next;
	};
	const result = await withBuiltCandidate(pinned, ports.readCheckout, async (built) => {
		const digests = await inspect(pinned, built, ports, enter).catch((error): ContentIssueJson[] => {
			// 덱 판독 자체가 실패하면 실험에 덧붙인 앞 모습을 빼고 다시 볼 수 있게 덱을 모른다는 표시를 남긴다.
			if (step === 'deck' && !machineTrouble(error)) return [{ line: '내용 검사를 마치지 못했습니다.', deck: null }];
			pinned.interrupted(machineTrouble(error) ? interruptionMessage('resources') : '내용 검사를 마치지 못했습니다. 잠시 뒤 다시 시도하세요.');
			return [];
		});
		if (!Array.isArray(digests)) return { value: await use(built, digests) };
		for (const { line, brief = line, deck, failure } of digests) {
			if (failure) pinned.report?.(line, brief, deck, failure);
			else pinned.report?.(line, brief, deck);
		}
		return null;
	}, enter, answerOnly);
	enter(step);
	// 상세 진단은 같은 기기의 명령에만 돌려준다. 서버에는 검사 단계만 기록한다.
	if (!result) console.warn('[content-landing] ' + (interrupted ? 'check interrupted: ' : 'validation failed: ') + step);
	return result && result.value;
}

/** 저장에서는 검사 거절과 검사 중단을 나눈다. 원문 대신 기기의 중단 안내만 전한다. */
export async function checkSave(input: CandidateInput, ports: CandidatePorts): Promise<boolean | { interrupted: string }> {
	let reason: string | undefined;
	const valid = await checkCandidate({ ...input, interrupted: (message) => { reason = message; } }, ports);
	return reason ? { interrupted: reason } : valid;
}

/** 통과 여부만 알려 준다. 빌더가 읽는 것이 그대로면 앞선 답을 다시 써서 빌드하지 않는다. */
export async function checkCandidate(input: CandidateInput, ports: CandidatePorts): Promise<boolean> {
	return await checked(input, ports, true, async () => true) === true;
}

/**
 * 라이브의 지금 판에 대한 답을 미리 만들어 둔다. 허브를 새로 설치한 뒤의 첫 저장이 빌드를 기다리지 않게 한다. 저장과 같은 입력으로
 * 빌드하므로, 도는 동안 들어온 저장은 이 빌드의 답을 기다렸다 쓴다. 실패하면 첫 저장이 스스로 빌드한다.
 */
export async function prepareAnswer(input: CandidateInput, readCheckout: CandidatePorts['readCheckout']) {
	const { commit } = await committedFiles(input.contentRoot, input.commit);
	return withBuiltCandidate({ ...input, commit, base: commit }, readCheckout, async ({ generation, paths, unchanged }) => ({
		commit, paths, unchanged, scenes: sceneMetasOf({ generation, lastBuild: null })
	}), undefined, true);
}

/** 라이브의 첫 빌드 전까지 덱 해석에만 미리 만든 장면을 쓴다. 저장 후보의 묶은 장면과 내용은 매번 따로 검사한다. */
export function createSavePreparation(
	input: CandidateInput, readCheckout: CandidatePorts['readCheckout'], live: () => Promise<ReturnType<typeof sceneMetasOf>>
) {
	let early: ReturnType<typeof prepareAnswer> | undefined;
	return {
		async firstBuild() {
			await live();
			early = undefined;
		},
		async prepare(signal: AbortSignal) {
			early = prepareAnswer({ ...input, signal, priority: constants.priority.PRIORITY_LOW }, readCheckout).catch(() => null);
			if (!await early) throw new Error('저장에 쓸 장면 목록을 미리 만들지 못했습니다.');
		},
		async readyForDeck() {
			if (!early) return true;
			const answer = await early;
			if (!answer) return false;
			const { commit, files } = await committedFiles(input.contentRoot, input.commit);
			return answer.commit === commit || answer.unchanged && sameInputs(answer.paths, files);
		},
		async scenes() {
			// 저장하지 않은 덱의 발표는 저장 준비를 기다리는 차례를 거치지 않는다.
			const current = live();
			if (!early) return current;
			return Promise.race([current, early.then((answer) => answer?.scenes ?? current)]);
		}
	};
}

/** 검사 실패와 게시 실패를 구분한다. use가 던지면 사본을 치운 뒤 호출자가 그 오류를 받는다. use에는 늘 새로 빌드한 세대를 준다. */
export async function withCheckedCandidate(
	input: CandidateInput, ports: CandidatePorts, use: (candidate: CheckedCandidate) => Promise<void>
): Promise<boolean> {
	return await checked(input, ports, false, async ({ contentRoot, commonDir, generation }, { deckDigests, missing }) => {
		const { dir } = generation;
		if (dir === null) throw new Error('세대 폴더가 없는 답은 게시할 수 없습니다.');
		await use({
			commit: input.commit, contentRoot, generation: { ...generation, dir, deckDigests }, commonDir,
			newMissing: (live, source) => newMissing(input, ports, missing, live, source),
			failedPins: generation.manifest.failedPins ?? []
		});
		return true;
	}) === true;
}
