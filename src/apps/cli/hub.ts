#!/usr/bin/env node
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hubRootFrom } from '../../platform/settings.server.ts';
import { THEME_CONTRACT, THEME_CONTRACT_DEFAULTS, THEME_FONT_FAMILY_NAMES } from '../../scene-kit/core.ts';
import { hubMain } from '../../slices/content-landing/index.server.ts';
import { committedDeckHashes } from '../../slices/deck-catalog/index.server.ts';
import {
	addSegmentTakes, differenceLines, editSegments, formatDeck, keepSegmentTakes, labelSegmentTake, listTakes, mergeSegmentTakes, openDeckText, pairSegmentTakes,
	passSegments, readDeckShape, removeSegmentTakes, segmentTitle, splitSegmentTake, textDifference, useSegmentTake
} from '../../slices/deck-editing/index.server.ts';
import { ENCODING, prepareExperimentMedia } from '../../slices/media/index.server.ts';
import { formatReference, latestAsk, markName, readRequest, requestPath } from '../../slices/requests/index.server.ts';
import { readCheckout } from '../../slices/workspaces/index.server.ts';
import { scanScenes } from '../../slices/scene-catalog/index.server.ts';
import { copyScene, deckCheckMain, pdfMain, sceneCode } from '../../slices/stage-build/index.server.ts';
import { drawnScene, expandDeck } from '../../slices/timeline/index.ts';
import { requestApi } from '../requests.server.ts';
import { checkMedia } from './check-media.ts';
import { checkedThemeWarning, drawDeckStops, openCheckedDeck, openPrintDeck, printDeck } from './print-deck.ts';

const hubRoot = hubRootFrom(fileURLToPath(import.meta.url));

process.exitCode = await hubMain(process.argv.slice(2), process.env, process.cwd(), {
	requests: { readRequest, requestPath },
	readRequests: {
		folder: requestApi(hubRoot).folder, readDeckShape, formatReference, latestAsk, markName, segmentTitle, scanScenes, hubScenes: join(hubRoot, 'src/scenes')
	},
	prepareMedia: (contentDir, files, report) => prepareExperimentMedia(
		{ contentDir, hubRoot, files, encoding: ENCODING },
		{ readCheckout, report }
	),
	emptyDeck: (id) => formatDeck({ v: 1, id, title: id, canvas: { w: 1280, h: 720 }, theme: 'default', segments: [] }),
	pdf: (args) => pdfMain(args, process.env, process.cwd(), new URL('./pdf.js', import.meta.url).href, {
		listScenes: scanScenes,
		themeContract: { names: THEME_CONTRACT, defaults: THEME_CONTRACT_DEFAULTS, fontFamilies: THEME_FONT_FAMILY_NAMES },
		openDeck: openPrintDeck,
		expandDeck,
		capturePdf: printDeck
	}),
	deckCheck: (args) => deckCheckMain(args, process.env, process.cwd(), new URL('./pdf.js', import.meta.url).href, {
		listScenes: scanScenes,
		themeContract: { names: THEME_CONTRACT, defaults: THEME_CONTRACT_DEFAULTS, fontFamilies: THEME_FONT_FAMILY_NAMES },
		openDeck: openCheckedDeck,
		checkMedia,
		expandDeck,
		segmentTitle,
		drawStops: drawDeckStops,
		themeWarning: checkedThemeWarning
	}),
	segments: { editSegments, passSegments },
	takes: {
		sceneCode: (root) => ({ ...sceneCode(root, hubRoot), drawnScene }),
		listTakes, keepSegmentTakes, addSegmentTakes, useSegmentTake, labelSegmentTake, pairSegmentTakes, removeSegmentTakes,
		mergeSegmentTakes, splitSegmentTake
	},
	copyScene: (root, wanted, id) => copyScene(root, hubRoot, wanted, id),
	decks: {
		difference: textDifference, differenceLines, segmentTitle, openDeckText, mediaHashes: committedDeckHashes,
		hubThemes: join(hubRoot, 'src/themes')
	}
});
