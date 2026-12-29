// 기본 테마의 theme.css 를 읽어 tokens.ts 를 쓴다. 만드는 일은 tokens-module.ts 의 순수 함수가 한다.
// 쓰는 법: pnpm themes:tokens
//
// Node 는 이 파일을 타입만 지우고 바로 돌린다. 그래서 슬라이스 코드를 부르지 않고, 계약 이름은 scene-kit 의 theme-contract.ts
// (지울 타입만 쓰는 파일)에서 바로 읽는다.
import { readFile, writeFile } from 'node:fs/promises';
import { THEME_CONTRACT, THEME_CONTRACT_DEFAULTS } from '../../src/scene-kit/theme-contract.ts';
import { ThemeTokensError, themeTokensModule } from './tokens-module.ts';

const THEME = new URL('../../src/themes/default/', import.meta.url);

try {
	const css = await readFile(new URL('theme.css', THEME), 'utf8');
	await writeFile(new URL('tokens.ts', THEME), themeTokensModule(css, THEME_CONTRACT, Object.keys(THEME_CONTRACT_DEFAULTS)));
	console.log('썼다: src/themes/default/tokens.ts');
} catch (error) {
	if (error instanceof ThemeTokensError) console.error(`tokens.ts 를 만들지 못했다: ${error.message}`);
	else console.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
	process.exitCode = 1;
}
