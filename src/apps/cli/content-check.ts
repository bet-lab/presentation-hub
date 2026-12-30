#!/usr/bin/env node
// 내용 폴더에서 돌리는 검사(.hub/check)의 진입점. 빌드하면 build/content-check.js 가 되고, 내용 폴더의 .hub/check 가 그것을 가리킨다.
// 허브는 이 파일의 링크를 푼 자리에서 찾고, 검사할 내용 폴더는 작업 폴더다. 테마 계약은 빌더와 같이 scene-kit 의 것을 넘긴다.
// 빌드한 세대의 장면을 그려 보는 검사와 라이브러리·덱이 가리키는 원본과 모든 파생본의 검사도 함께 돌린다.
import { THEME_CONTRACT, THEME_CONTRACT_DEFAULTS, THEME_FONT_FAMILY_NAMES } from '../../scene-kit/core.ts';
import { scanScenes } from '../../slices/scene-catalog/index.server.ts';
import { contentCheckMain } from '../../slices/stage-build/index.server.ts';
import { requestHistory } from '../../slices/content-landing/index.server.ts';
import { checkContent } from '../requests.server.ts';
import { readCheckout } from '../../slices/workspaces/index.server.ts';
import { drawScenes } from './draw-scenes.ts';

process.exitCode = await contentCheckMain(
	import.meta.url,
	process.cwd(),
	scanScenes,
	{ names: THEME_CONTRACT, defaults: THEME_CONTRACT_DEFAULTS, fontFamilies: THEME_FONT_FAMILY_NAMES },
	drawScenes,
	(roots) => checkContent(
		() => requestHistory(roots.contentRoot, readCheckout, 'HEAD', 'refs/heads/main'), roots, { readCheckout }
	)
);
