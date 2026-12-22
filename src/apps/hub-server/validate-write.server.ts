import { withCaptureBrowser } from '../../platform/capture-browser.server.ts';
import { captureMedia } from '../../platform/capture-server.server.ts';
import { captureScreens } from '../../slices/capture/index.server.ts';
import type { ReferenceBase } from '../../slices/content-landing/index.server.ts';
import { checkLibraryMedia } from '../library.server.ts';
import { listDecks } from '../../slices/deck-catalog/index.server.ts';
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

/** 쓰기 큐 안에서 부른다. 검사한 세대와 사본은 use가 끝날 때까지만 살아 있다. */
export function withValidatedWriteCandidate(
	input: CandidateInput, use: (candidate: CheckedCandidate) => Promise<void>, referenceBase?: ReferenceBase
): Promise<boolean> {
	return withCheckedCandidate(input, {
		readCheckout,
		listScenes: scanScenes,
		listDecks: (contentRoot, generation) =>
			listDecks({ contentRoot, scenes: sceneMetasOf({ generation, lastBuild: null }) }),
		checkMedia: (roots, commonDir) => checkLibraryMedia(roots, sharedMedia(commonDir), input.reportLibrary, referenceBase),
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

export function validateWriteCandidate(input: CandidateInput, referenceBase?: ReferenceBase): Promise<boolean> {
	return withValidatedWriteCandidate(input, async () => {}, referenceBase).catch(() => false);
}
