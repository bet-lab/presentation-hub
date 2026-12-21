import { THEME_CONTRACT, THEME_FONT_FAMILY_NAMES } from '../../scene-kit/core.ts';
import { bake, bakePair, subsetFonts } from '../../slices/bake/index.server.ts';
import { deckIdIssue, deckSourcePaths, openDeck, openedDeckMediaUses, presenterDeck } from '../../slices/deck-catalog/index.server.ts';
import { mediaSourcePaths, openMediaShelf } from '../../slices/media/index.server.ts';
import { scanScenes } from '../../slices/scene-catalog/index.server.ts';
import type { BakePorts } from '../../slices/stage-build/index.server.ts';
import { readCheckout } from '../../slices/workspaces/index.server.ts';

export const bakePorts: BakePorts = {
	listScenes: scanScenes,
	themeContract: { names: THEME_CONTRACT, fontFamilies: THEME_FONT_FAMILY_NAMES },
	readCheckout,
	deckIdIssue,
	deckSourcePaths,
	mediaSourcePaths: (roots) => mediaSourcePaths(roots, readCheckout),
	openDeck: async (input) => {
		const opened = await openDeck(input);
		return { opened, presenter: presenterDeck(opened), uses: openedDeckMediaUses(opened, input.scenes) };
	},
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
