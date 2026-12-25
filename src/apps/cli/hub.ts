#!/usr/bin/env node
import { fileURLToPath } from 'node:url';
import { hubRootFrom } from '../../platform/settings.server.ts';
import { THEME_CONTRACT, THEME_FONT_FAMILY_NAMES } from '../../scene-kit/core.ts';
import { hubMain } from '../../slices/content-landing/index.server.ts';
import { editSegments, formatDeck, passSegments, segmentTitle } from '../../slices/deck-editing/index.server.ts';
import { ENCODING, prepareExperimentMedia } from '../../slices/media/index.server.ts';
import { readRequest, requestPath } from '../../slices/requests/index.server.ts';
import { readCheckout } from '../../slices/workspaces/index.server.ts';
import { scanScenes } from '../../slices/scene-catalog/index.server.ts';
import { deckCheckMain, pdfMain } from '../../slices/stage-build/index.server.ts';
import { expandDeck } from '../../slices/timeline/index.ts';
import { checkMedia } from './check-media.ts';
import { drawDeckStops, openPrintDeck, printDeck } from './print-deck.ts';

process.exitCode = await hubMain(process.argv.slice(2), process.env, process.cwd(), {
	requests: { readRequest, requestPath },
	prepareMedia: (contentDir, files, report) => prepareExperimentMedia(
		{ contentDir, hubRoot: hubRootFrom(fileURLToPath(import.meta.url)), files, encoding: ENCODING },
		{ readCheckout, report }
	),
	emptyDeck: (id) => formatDeck({ v: 1, id, title: id, canvas: { w: 1280, h: 720 }, theme: 'default', segments: [] }),
	pdf: (args) => pdfMain(args, process.env, process.cwd(), new URL('./pdf.js', import.meta.url).href, {
		listScenes: scanScenes,
		themeContract: { names: THEME_CONTRACT, fontFamilies: THEME_FONT_FAMILY_NAMES },
		openDeck: openPrintDeck,
		capturePdf: printDeck
	}),
	deckCheck: (args) => deckCheckMain(args, process.env, process.cwd(), new URL('./pdf.js', import.meta.url).href, {
		listScenes: scanScenes,
		themeContract: { names: THEME_CONTRACT, fontFamilies: THEME_FONT_FAMILY_NAMES },
		openDeck: openPrintDeck,
		checkMedia,
		expandDeck,
		segmentTitle,
		drawStops: drawDeckStops
	}),
	segments: { editSegments, passSegments }
});
