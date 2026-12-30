#!/usr/bin/env node
// 덱의 PDF 를 만드는 명령의 진입점. 빌드하면 build/pdf.js 가 되고, 내용 폴더의 .hub/pdf 와 허브의 pnpm pdf 가 그것을 가리킨다.
// 허브는 이 파일의 링크를 푼 자리에서 찾는다. 테마 계약은 빌더와 같이 scene-kit 의 것을 넘긴다.
import { THEME_CONTRACT, THEME_CONTRACT_DEFAULTS, THEME_FONT_FAMILY_NAMES } from '../../scene-kit/core.ts';
import { scanScenes } from '../../slices/scene-catalog/index.server.ts';
import { pdfMain } from '../../slices/stage-build/index.server.ts';
import { expandDeck } from '../../slices/timeline/index.ts';
import { openPrintDeck, printDeck } from './print-deck.ts';

process.exitCode = await pdfMain(process.argv.slice(2), process.env, process.cwd(), import.meta.url, {
	listScenes: scanScenes,
	themeContract: { names: THEME_CONTRACT, defaults: THEME_CONTRACT_DEFAULTS, fontFamilies: THEME_FONT_FAMILY_NAMES },
	openDeck: openPrintDeck,
	expandDeck,
	capturePdf: printDeck
});
