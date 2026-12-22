import { withCaptureBrowser } from '../../platform/capture-browser.server.ts';
import { captureMedia } from '../../platform/capture-server.server.ts';
import { captureScreens } from '../../slices/capture/index.server.ts';
import { requestHistory, type ReferenceBase } from '../../slices/content-landing/index.server.ts';
import { checkContent } from '../requests.server.ts';
import { listDecks } from '../decks.server.ts';
import { openMediaShelf } from '../../slices/media/index.server.ts';
import { scanScenes } from '../../slices/scene-catalog/index.server.ts';
import { checkScenes, overflowsInPage } from '../../slices/scene-check/index.server.ts';
import {
	captureDocument,
	sceneMetasOf,
	withCheckedCandidate,
	type CandidateInput,
	type CheckedCandidate
} from '../../slices/stage-build/index.server.ts';
import { expandDeck } from '../../slices/timeline/index.ts';
import { readCheckout } from '../../slices/workspaces/index.server.ts';

const sharedMedia = (commonDir: string) => ({ readCheckout: async () => ({ commonDir, branch: null }) });

/** 쓰기 큐 안에서 부른다. 검사한 세대와 사본은 use가 끝날 때까지만 살아 있다. base는 이 커밋을 받을 쪽이 이미 가진 판이다. */
export function withValidatedWriteCandidate(
	input: CandidateInput, use: (candidate: CheckedCandidate) => Promise<void>,
	referenceBase?: ReferenceBase, base = 'refs/heads/main'
): Promise<boolean> {
	return withCheckedCandidate(input, {
		readCheckout,
		listScenes: scanScenes,
		listDecks: (contentRoot, generation) =>
			listDecks({ contentRoot, scenes: sceneMetasOf({ generation, lastBuild: null }) }),
		checkMedia: (roots, commonDir) => checkContent(
			() => requestHistory(input.contentRoot, readCheckout, input.commit, base),
			roots, sharedMedia(commonDir), input.reportLibrary, referenceBase
		),
		checkScenes: (o, commonDir) => {
			const shelf = openMediaShelf(o, sharedMedia(commonDir));
			return withCaptureBrowser('chromium', (withPage) => checkScenes({ ...o, saveReport: false }, {
				expandDeck,
				captureScreens: (request) => captureScreens(request, withPage, overflowsInPage),
				hasMedia: shelf.verified,
				serveMedia: captureMedia(shelf.serve),
				captureDocument: (deck) => captureDocument({ generationDir: o.generationDir, manifest: o.manifest, deck })
			}));
		}
	}, use);
}

/** 저장은 바로 앞 커밋에 이어진다. 라이브와 실험 모두 그 사본의 앞 판과 견준다. */
export function validateWriteCandidate(input: CandidateInput, referenceBase?: ReferenceBase): Promise<boolean> {
	return withValidatedWriteCandidate(input, async () => {}, referenceBase, input.commit + '^1').catch(() => false);
}
