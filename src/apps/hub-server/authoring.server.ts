import { withCaptureBrowser } from '../../platform/capture-browser.server.ts';
import { captureMedia } from '../../platform/capture-server.server.ts';
import type { HubSettings } from '../../platform/settings.server.ts';
import { captureScreens } from '../../slices/capture/index.server.ts';
import { segmentMediaUses } from '../../slices/deck-catalog/index.server.ts';
import { openMediaShelf } from '../../slices/media/index.server.ts';
import { previewDeck } from '../../slices/scene-catalog/index.server.ts';
import { authorCandidate, type AuthoringCommand, type AuthoringResult, type CandidateInput } from '../../slices/stage-build/index.server.ts';
import { expandDeck } from '../../slices/timeline/index.ts';
import { readCheckout } from '../../slices/workspaces/index.server.ts';
import { openDeckWithMedia } from '../open-deck.server.ts';
import { withValidatedWriteCandidate } from './validate-write.server.ts';

export type { AuthoringCommand, AuthoringResult };

/** 검사 때 고정한 공용 폴더에서 매체 바이트를 찾고, 덱과 파생본 관계는 검사한 사본에서만 읽는다. */
export function runAuthoring(
	input: CandidateInput & Pick<HubSettings, 'cacheDir' | 'captureEngine'>, command: AuthoringCommand
): Promise<AuthoringResult> {
	return authorCandidate(input, command, {
		readCheckout,
		withValidated: withValidatedWriteCandidate,
		forShot: ({ contentRoot, commonDir }, scenes) => {
			const shelf = openMediaShelf({ contentRoot, hubRoot: input.hubRoot }, { readCheckout: async () => ({ commonDir, branch: null }) });
			return {
				open: (id) => openDeckWithMedia({ contentRoot, id, scenes }, shelf),
				preview: previewDeck,
				expand: (deck) => expandDeck(deck, scenes),
				hashes: (segment) => segmentMediaUses([segment], scenes).map(({ ref }) => ref.slice('media:'.length)),
				hasMedia: shelf.verified,
				serveMedia: captureMedia(shelf.serve)
			};
		},
		capture: (request) => withCaptureBrowser(input.captureEngine, (withPage) => captureScreens(request, withPage, () => []))
	});
}
