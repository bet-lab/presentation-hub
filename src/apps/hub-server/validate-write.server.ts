import { withCaptureBrowser } from '../../platform/capture-browser.server.ts';
import { captureMedia } from '../../platform/capture-server.server.ts';
import { captureScreens } from '../../slices/capture/index.server.ts';
import { listDeckMedia, listDecks } from '../../slices/deck-catalog/index.server.ts';
import { checkDeckMedia, openMediaShelf } from '../../slices/media/index.server.ts';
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

/** 쓰기 큐 안에서 부른다. 검사한 세대와 사본은 use가 끝날 때까지만 살아 있다. */
export function withValidatedWriteCandidate(input: CandidateInput, use: (candidate: CheckedCandidate) => Promise<void>): Promise<boolean> {
	return withCheckedCandidate(input, {
		readCheckout,
		listScenes: scanScenes,
		listDecks: (contentRoot, generation) =>
			listDecks({ contentRoot, scenes: sceneMetasOf({ generation, lastBuild: null }) }),
		checkMedia: async (roots, commonDir) =>
			checkDeckMedia({ ...roots, decks: await listDeckMedia(roots), verifyBytes: true }, sharedMedia(commonDir)),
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

export function validateWriteCandidate(input: CandidateInput): Promise<boolean> {
	return withValidatedWriteCandidate(input, async () => {}).catch(() => false);
}
