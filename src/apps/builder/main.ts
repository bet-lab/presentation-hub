// 빌더 프로세스의 진입점. 요청 한 줄을 읽어 세대를 빌드하고 결과 한 줄을 쓴다. 어느 뿌리를 훑을지는 요청이 정한다.
// 테마 정적 검사가 보는 계약(이름 목록과 그 가운데 글꼴 가족 변수)은 scene-kit 의 것을 넘긴다.
import { THEME_CONTRACT, THEME_CONTRACT_DEFAULTS, THEME_FONT_FAMILY_NAMES } from '../../scene-kit/core.ts';
import { scanScenes } from '../../slices/scene-catalog/index.server.ts';
import { builderMain } from '../../slices/stage-build/index.server.ts';

await builderMain(process.stdin, process.stdout, scanScenes, { names: THEME_CONTRACT, defaults: THEME_CONTRACT_DEFAULTS, fontFamilies: THEME_FONT_FAMILY_NAMES });
