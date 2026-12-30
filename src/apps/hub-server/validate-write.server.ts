import { withCaptureBrowser } from '../../platform/capture-browser.server.ts';
import { captureMedia } from '../../platform/capture-server.server.ts';
import { captureScreens } from '../../slices/capture/index.server.ts';
import { requestHistory, type ReferenceBase } from '../../slices/content-landing/index.server.ts';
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
function candidatePorts(input: CandidateInput & { base: string }, referenceBase?: ReferenceBase): CandidatePorts {
	return {
		readCheckout,
		listScenes: scanScenes,
		listDecks: (contentRoot, generation) =>
			listDecksToCheck({ contentRoot, scenes: sceneMetasOf({ generation, lastBuild: null }) }),
		checkMedia: (roots, commonDir, committed) => checkContent(
			() => requestHistory(input.contentRoot, readCheckout, input.commit, input.base),
			roots, { ...sharedMedia(commonDir), committed }, input.reportLibrary, referenceBase
		),
		checkScenes: (o, commonDir) => {
			const shelf = openMediaShelf(o, sharedMedia(commonDir));
			return withCaptureBrowser('chromium', (withPage, browser) => checkScenes({ ...o, saveReport: false }, {
				expandDeck,
				captureScreens: (request) => captureScreens(request, withPage, overflowsInPage),
				hasMedia: shelf.verified,
				serveMedia: captureMedia(shelf.serve),
				captureDocument: (deck) => captureDocument({ generationDir: o.generationDir, manifest: o.manifest, deck }),
				passed: { record: createPassRecord(input.cacheDir), browser, before: () => baseManifest(input, readCheckout) }
			}));
		}
	};
}

/**
 * 검사한 세대와 사본은 use가 끝날 때까지만 살아 있다. base는 이 커밋을 받을 쪽이 이미 가진 판이다.
 * 쓰기 큐 밖에서 부르면 도는 사이에 main이 움직일 수 있으므로 base에 커밋을 준다.
 */
export function withValidatedWriteCandidate(
	input: CandidateInput, use: (candidate: CheckedCandidate) => Promise<void>,
	referenceBase?: ReferenceBase, base = 'refs/heads/main'
): Promise<boolean> {
	const from = { ...input, base };
	return withCheckedCandidate(from, candidatePorts(from, referenceBase), use);
}

/** 저장은 바로 앞 커밋에 이어진다. 라이브와 실험 모두 그 사본의 앞 판에서 바뀐 것만 다시 본다. */
export async function validateWriteCandidate(input: CandidateInput, referenceBase?: ReferenceBase): Promise<boolean> {
	const from = { ...input, base: input.commit + '^1' };
	return checkCandidate(from, candidatePorts(from, referenceBase)).catch(() => false);
}

/** 저장 응답에는 고정한 중단 안내만 싣고 원문과 경로가 섞일 수 있는 검사 진단은 내보내지 않는다. */
export async function validateSave(input: CandidateInput, referenceBase?: ReferenceBase) {
	const from = { ...input, base: input.commit + '^1' };
	return checkSave(from, candidatePorts(from, referenceBase));
}

/** 허브를 켠 뒤 첫 저장이 쓸 답을 미리 만든다. commit에는 브랜치 이름을 주어도 된다. */
export const prepareWriteAnswer = (input: CandidateInput): Promise<void> => prepareAnswer(input, readCheckout);
