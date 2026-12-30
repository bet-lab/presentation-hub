import { openBakeDeck } from '../open-deck.server.ts';
import { THEME_CONTRACT, THEME_CONTRACT_DEFAULTS, THEME_FONT_FAMILY_NAMES } from '../../scene-kit/core.ts';
import { bake, bakePair, subsetFonts } from '../../slices/bake/index.server.ts';
import { deckIdIssue } from '../../slices/deck-editing/index.server.ts';
import { deckSourcePaths } from '../decks.server.ts';
import { mediaSourcePaths, openMediaShelf } from '../../slices/media/index.server.ts';
import { scanScenes } from '../../slices/scene-catalog/index.server.ts';
import type { BakePorts } from '../../slices/stage-build/index.server.ts';
import { readCheckout } from '../../slices/workspaces/index.server.ts';

export const bakePorts: BakePorts = {
	listScenes: scanScenes,
	themeContract: { names: THEME_CONTRACT, defaults: THEME_CONTRACT_DEFAULTS, fontFamilies: THEME_FONT_FAMILY_NAMES },
	readCheckout,
	deckIdIssue,
	deckSourcePaths,
	mediaSourcePaths: (roots) => mediaSourcePaths(roots, readCheckout),
	openDeck: openBakeDeck,
	selectMedia: (roots, uses) => openMediaShelf(roots, { readCheckout }).selectForBake({ contentRoot: roots.contentRoot, uses }),
	subsetFonts,
	bake: (roots, input, build) => {
		const shelf = openMediaShelf(roots, { readCheckout });
		return bake(input, { build, readMedia: (hash) => shelf.read(hash), warn: (text) => process.stderr.write(text + '\n') });
	},
	bakePair: (roots, input, build) => {
		const shelf = openMediaShelf(roots, { readCheckout });
		return bakePair(input, { build, readMedia: (hash) => shelf.read(hash) });
	}
};
