/** 파일 편집용 작업 사본에 있는 테마 하나의 CSS와 생성 토큰을 맞춘다. */
import { readFileSync, realpathSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { THEME_CONTRACT, THEME_CONTRACT_DEFAULTS } from '../../src/scene-kit/theme-contract.ts';
import { fileExperiment } from '../../src/slices/content-landing/index.server.ts';
import { fillTheme } from './fill-module.ts';
import { openTheme } from './fill-files.ts';

const USAGE = '사용법 (hub try가 돌려준 폴더에서): pnpm -C <허브 폴더> themes:fill <테마 id> [--check] [--server <주소>]';
const DEFAULT_CSS = new URL('../../src/themes/default/theme.css', import.meta.url);

/** pnpm은 패키지 쪽에서 스크립트를 실행하므로 호출한 작업 사본의 뿌리를 INIT_CWD에서 찾는다. */
async function main(): Promise<number> {
	const { positionals, values, tokens } = parseArgs({
		allowPositionals: true, tokens: true,
		options: { check: { type: 'boolean' }, server: { type: 'string' }, help: { type: 'boolean', short: 'h' } }
	});
	if (tokens.filter((token) => token.kind === 'option').length !== Object.keys(values).length) throw new Error(USAGE);
	if (values.help) {
		console.log(USAGE);
		return 0;
	}
	const [id] = positionals;
	if (positionals.length !== 1 || !/^[a-z0-9]+(?:-[a-z0-9]+)*(?:--[a-z0-9]+(?:-[a-z0-9]+)*)?$/.test(id) || id === 'default') {
		throw new Error('기본 테마 외의 내용 테마 id 하나가 필요합니다. ' + USAGE);
	}
	const cwd = realpathSync.native(process.env.INIT_CWD ?? process.cwd());
	const active = await fileExperiment(cwd, process.env, values.server);
	const theme = openTheme(cwd, id, active);
	const plan = fillTheme(theme.css, theme.tokens, readFileSync(DEFAULT_CSS, 'utf8'), id, THEME_CONTRACT, Object.keys(THEME_CONTRACT_DEFAULTS));
	const stale = theme.tokens !== plan.tokens;
	if (!plan.missing.length && !stale) {
		console.log(`${id}: theme.css와 tokens.ts가 계약과 일치합니다.`);
		return 0;
	}
	const details = [
		plan.missing.length ? `빠진 계약 이름 ${plan.missing.join(', ')}` : '',
		stale ? 'tokens.ts 생성 필요' : ''
	].filter(Boolean).join(' · ');
	if (values.check) {
		console.error(`${id}: ${details}`);
		return 1;
	}
	theme.write(plan);
	console.log(`${id}: 반영할 파일을 준비했습니다. ${details}`);
	return 0;
}

try {
	process.exitCode = await main();
} catch (error) {
	console.error(`themes:fill: ${error instanceof Error ? error.message : String(error)}`);
	process.exitCode = 1;
}
