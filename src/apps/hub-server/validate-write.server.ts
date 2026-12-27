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
	committedFiles,
	sceneMetasOf,
	warmedCheck,
	withBuiltCandidate,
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
		checkMedia: (roots, commonDir) => checkContent(
			() => requestHistory(input.contentRoot, readCheckout, input.commit, input.base),
			roots, sharedMedia(commonDir), input.reportLibrary, referenceBase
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

/** 편집기를 열 때 지금 커밋을 미리 지어 답을 기억해 둔다. 바뀐 것이 없는 판이라 장면은 그리지 않는다. */
export const createWriteCheck = (candidate: (commit: string) => CandidateInput) => warmedCheck({
	async prepare() {
		const input = candidate('HEAD');
		const { commit } = await committedFiles(input.contentRoot, input.commit);
		const from = { ...input, commit, base: commit };
		// 실제 저장이 검사를 수행한다. 여기서는 빌더의 답만 채워 두고 저장을 기다리게 하지 않는다.
		await withBuiltCandidate(from, readCheckout, async () => true, undefined, true);
	},
	check: (commit: string, referenceBase?: ReferenceBase) => validateWriteCandidate(candidate(commit), referenceBase)
});
