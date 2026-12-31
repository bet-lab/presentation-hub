import { withCaptureBrowser } from '../../platform/capture-browser.server.ts';
import { captureMedia } from '../../platform/capture-server.server.ts';
import { captureScreens } from '../../slices/capture/index.server.ts';
import { requestHistory, themeChecks, type ReferenceBase } from '../../slices/content-landing/index.server.ts';
import { checkContent } from '../requests.server.ts';
import { listDecksToCheck } from '../decks.server.ts';
import { openMediaShelf } from '../../slices/media/index.server.ts';
import { scanScenes } from '../../slices/scene-catalog/index.server.ts';
import { checkScenes, createPassRecord, overflowsInPage } from '../../slices/scene-check/index.server.ts';
import {
	baseManifest,
	captureDocument,
	checkCandidate,
	checkSave,
	prepareAnswer,
	sceneMetasOf,
	withCheckedCandidate,
	type CandidateInput,
	type CandidatePorts,
	type CheckedCandidate
} from '../../slices/stage-build/index.server.ts';
import { expandDeck } from '../../slices/timeline/index.ts';
import { readCheckout } from '../../slices/workspaces/index.server.ts';

const sharedMedia = (commonDir: string) => ({ readCheckout: async () => ({ commonDir, branch: null }) });

/** 매체 이력과 장면은 같은 앞 판(base)에 대어 본다. 바뀌지 않은 것은 그 판에서 이미 통과했다. */
async function candidatePorts(input: CandidateInput & { base: string; remote?: string }, referenceBase?: ReferenceBase, sceneFailures?: string[]) {
	const history = requestHistory(input.contentRoot, readCheckout, input.commit, input.base);
	const selection = history.then((value) => themeChecks(value, { remote: input.remote }));
	// 사본을 열 수 없는 원인은 기존 준비 단계에서 진단한다. 준비되더라도 판독 실패를 검사 통과로 보지 않는다.
	const { skip, resume, base, previous } = await selection.catch(() => themeChecks(null));
	const ports: CandidatePorts = {
		themeFailure: (id) => sceneFailures?.push('테마 「' + id + '」의 CSS와 글꼴을 확인해 주세요.'),
		readCheckout,
		listScenes: scanScenes,
		listDecks: (contentRoot, generation) =>
			listDecksToCheck({ contentRoot, scenes: sceneMetasOf({ generation, lastBuild: null }) }),
		checkMedia: async (roots, commonDir, committed) => {
			const checked = await checkContent(
				() => history, roots, { ...sharedMedia(commonDir), committed }, input.reportLibrary, referenceBase
			);
			return { ...checked, issues: [...checked.issues, ...(await selection).issues] };
		},
		checkScenes: (o, commonDir) => {
			const shelf = openMediaShelf(o, sharedMedia(commonDir));
			return withCaptureBrowser('chromium', (withPage, browser) => checkScenes({ ...o, saveReport: false }, {
				expandDeck, skip, resume, sceneFailures,
				captureScreens: (request) => captureScreens(request, withPage, overflowsInPage),
				hasMedia: shelf.verified,
				serveMedia: captureMedia(shelf.serve),
				captureDocument: (deck) => captureDocument({ generationDir: o.generationDir, manifest: o.manifest, deck }),
				passed: { record: createPassRecord(input.cacheDir), browser, before: () => baseManifest({ ...input, base: previous }, readCheckout) }
			}));
		}
	};
	return { ports, candidate: { ...input, base } };
}

/**
 * 검사한 세대와 사본은 use가 끝날 때까지만 살아 있다. base는 이 커밋을 받을 쪽이 이미 가진 판이다.
 * 쓰기 큐 밖에서 부르면 도는 사이에 main이 움직일 수 있으므로 base에 커밋을 준다.
 */
export async function withValidatedWriteCandidate(
	input: CandidateInput & { remote?: string }, use: (candidate: CheckedCandidate) => Promise<void>,
	referenceBase?: ReferenceBase, base = 'refs/heads/main'
): Promise<boolean> {
	const from = { ...input, base };
	const { ports, candidate } = await candidatePorts(from, referenceBase);
	return withCheckedCandidate(candidate, ports, use);
}

/** 저장은 바로 앞 커밋에 이어진다. 라이브와 실험 모두 그 사본의 앞 판에서 바뀐 것만 다시 본다. */
export async function validateWriteCandidate(input: CandidateInput, referenceBase?: ReferenceBase, sceneFailures?: string[]): Promise<boolean> {
	const from = { ...input, base: input.commit + '^1' };
	const { candidate, ports } = await candidatePorts(from, referenceBase, sceneFailures);
	return checkCandidate(candidate, ports).catch(() => false);
}

/** 저장 응답에는 고정한 중단 안내만 싣고 원문과 경로가 섞일 수 있는 검사 진단은 내보내지 않는다. */
export async function validateSave(input: CandidateInput, referenceBase?: ReferenceBase, sceneFailures?: string[]) {
	const from = { ...input, base: input.commit + '^1' };
	const { candidate, ports } = await candidatePorts(from, referenceBase, sceneFailures);
	return checkSave(candidate, ports);
}

/** 허브를 켠 뒤 첫 저장이 쓸 답을 미리 만든다. commit에는 브랜치 이름을 주어도 된다. */
export const prepareWriteAnswer = (input: CandidateInput) => prepareAnswer(input, readCheckout);
