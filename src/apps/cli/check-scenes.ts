// pnpm check:scenes [--content <내용 폴더>] 의 진입점. 빌드하면 build/check-scenes.js 가 된다.
// 내용 폴더(없으면 허브의 examples/content)를 빌드해 그 세대의 장면을 실제 브라우저에 그려 보고, 그 폴더의 덱이 가리키는 매체가
// 빠졌는지 본다. 테마 계약은 빌더와 같이 scene-kit 의 것을 넘긴다.
import { THEME_CONTRACT, THEME_CONTRACT_DEFAULTS, THEME_FONT_FAMILY_NAMES } from '../../scene-kit/core.ts';
import { scanScenes } from '../../slices/scene-catalog/index.server.ts';
import { checkScenesMain } from '../../slices/stage-build/index.server.ts';
import { checkMedia } from './check-media.ts';
import { drawScenes } from './draw-scenes.ts';

process.exitCode = await checkScenesMain(
	process.argv.slice(2),
	process.env,
	process.cwd(),
	import.meta.url,
	scanScenes,
	{ names: THEME_CONTRACT, defaults: THEME_CONTRACT_DEFAULTS, fontFamilies: THEME_FONT_FAMILY_NAMES },
	drawScenes,
	checkMedia
);
