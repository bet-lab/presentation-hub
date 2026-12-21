#!/usr/bin/env node
import { THEME_CONTRACT, THEME_FONT_FAMILY_NAMES } from '../../scene-kit/core.ts';
import { hubMain } from '../../slices/content-landing/index.server.ts';
import { formatDeck } from '../../slices/deck-catalog/index.server.ts';
import { scanScenes } from '../../slices/scene-catalog/index.server.ts';
import { pdfMain } from '../../slices/stage-build/index.server.ts';
import { openPrintDeck, printDeck } from './print-deck.ts';

process.exitCode = await hubMain(process.argv.slice(2), process.env, process.cwd(), {
	emptyDeck: (id) => formatDeck({ v: 1, id, title: id, canvas: { w: 1280, h: 720 }, theme: 'default', segments: [] }),
	pdf: (args) => pdfMain(args, process.env, process.cwd(), new URL('./pdf.js', import.meta.url).href, {
		listScenes: scanScenes,
		themeContract: { names: THEME_CONTRACT, fontFamilies: THEME_FONT_FAMILY_NAMES },
		openDeck: openPrintDeck,
		capturePdf: printDeck
	})
});
