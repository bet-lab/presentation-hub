// 허브 화면 계획 10절 '디자인 규칙 린트'. 리포의 실제 설정(eslint.config.js, stylelint.config.js)으로 예시를 린트한다.
// 예시는 허브 화면 소스의 자리(TARGET)에 있는 것처럼 린트한다. 그래서 규칙과 함께 설정이 거는 범위도 본다.
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ESLint } from 'eslint';
import stylelint from 'stylelint';
import { expect, it } from 'vitest';
import { RAW_VALUE_EXCEPTIONS } from '../../lint/design-scope.ts';

const FIXTURES = 'tests/fixtures/design-lint';
// 허브 화면 소스 안의 자리. 실제 파일은 없고, 린트에 넘기는 경로로만 쓴다
const TARGET = 'src/hub-ui/parts/design-lint-example';

const NO_RAW = 'design/no-raw-design-value';
const ROUNDED = 'design/no-rounded-side-line';
const ARROW = 'design/no-arrow-beside-label';
const SCENE = 'design/no-scene-variable';
const MAX_LINES = 'max-lines';
// 이 시험이 보는 규칙. 다른 린트 규칙(권장 규칙 등)의 지적은 세지 않는다
const DESIGN_RULES = [NO_RAW, ROUNDED, ARROW, SCENE, MAX_LINES];

type Finding = { rule: string; line: number; severity: 'error' | 'warning' };

const eslint = new ESLint();

/** 두 린트를 경로(filePath)의 자리에서 돌린다. 읽지 못한 파일(구문 오류)은 지적이 0 이 되므로 시험을 실패시킨다 */
const lint = async (code: string, filePath: string): Promise<Finding[]> => {
	const findings: Finding[] = [];
	if (filePath.endsWith('.svelte') || filePath.endsWith('.ts')) {
		for (const result of await eslint.lintText(code, { filePath: resolve(filePath), warnIgnored: false })) {
			for (const m of result.messages) {
				expect(m.fatal ?? false, `${filePath}: ${m.message}`).toBe(false);
				if (m.ruleId !== null && DESIGN_RULES.includes(m.ruleId)) {
					findings.push({ rule: m.ruleId, line: m.line, severity: m.severity === 2 ? 'error' : 'warning' });
				}
			}
		}
	}
	if (filePath.endsWith('.svelte') || filePath.endsWith('.css')) {
		const { results } = await stylelint.lint({ code, codeFilename: resolve(filePath), configFile: 'stylelint.config.js' });
		for (const result of results) {
			expect(result.parseErrors, filePath).toEqual([]);
			for (const w of result.warnings) {
				expect(DESIGN_RULES, `${filePath}: ${w.text}`).toContain(w.rule);
				findings.push({ rule: w.rule, line: w.line, severity: w.severity === 'error' ? 'error' : 'warning' });
			}
		}
	}
	return findings.sort((a, b) => a.line - b.line || a.rule.localeCompare(b.rule));
};

const fixtures = (kind: 'bad' | 'good'): string[] => readdirSync(`${FIXTURES}/${kind}`).sort();
const read = (kind: 'bad' | 'good', name: string): string => readFileSync(`${FIXTURES}/${kind}/${name}`, 'utf8');
const errors = (rule: string, ...lines: number[]): Finding[] => lines.map((line) => ({ rule, line, severity: 'error' }));

// 위반 예시마다 걸려야 하는 규칙과 줄. 표에 없는 지적이 나와도 실패한다
const BAD: Record<string, Finding[]> = {
	// 규칙 1: hex 셋(사용자 정의 속성 값 포함)과 색 함수 열(rgb, rgba, hsl, hsla, hwb, lab, lch, oklab, oklch, color), 그림자 속의 색
	'color-literals.css': errors(NO_RAW, 3, 4, 5, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18),
	'font-size-px.css': errors(NO_RAW, 3, 6, 9),
	// @apply 의 임의 값 둘(px 글자 크기, hex)
	'apply-values.css': errors(NO_RAW, 3, 3),
	// border-left, inline-start 의 폭, border-right-color, inset 그림자, @apply 둘, @apply 와 선언, 같은 요소의 &:hover·@media
	'rounded-side-line.css': errors(ROUNDED, 4, 8, 12, 16, 19, 23, 28, 31),
	// ::after, :before 의 이스케이프(\2192), 중첩한 &::after, @apply 의 after:content-[…]
	'arrow-content.css': errors(ARROW, 3, 6, 10, 14),
	'scene-variable.css': errors(SCENE, 3),
	// <style> 과 정적 style 속성
	'StyleBlock.svelte': [
		...errors(NO_RAW, 2, 7, 8),
		...errors(SCENE, 2, 11),
		...errors(ROUNDED, 10),
		...errors(ARROW, 14)
	],
	// 스크립트의 문자열, 임의 값(px 글자 크기, hex, oklch, 변형 붙은 rgb, 임의 속성, length:, class: 지시자, calc)
	'TailwindValues.svelte': errors(NO_RAW, 4, 7, 8, 9, 10, 11, 12, 13, 14),
	// style: 지시자 셋, style 속성의 식 셋
	'StyleDirective.svelte': errors(NO_RAW, 6, 7, 8, 9, 10, 11),
	// border-l, border-s, 조건부 border-r, 변형 붙은 rounded 와 border-e, style 속성, inset 그림자, style: 지시자, class: 지시자
	'RoundedSide.svelte': errors(ROUNDED, 6, 7, 8, 9, 10, 11, 12, 13),
	// → › » ↗ ⟶, 식 안의 글자, role="link", ->, after:content-['→']
	'ArrowText.svelte': errors(ARROW, 6, 7, 8, 9, 10, 11, 12, 13, 14),
	// Arrow*, Chevron*, MoveRight, 감싼 아이콘, 식으로 된 글
	'ArrowIcon.svelte': errors(ARROW, 10, 11, 12, 13, 14),
	// 주석 없음, 까닭이 빔, 구분 기호 없음, 글이 있어 주석이 소용없음, 주석이 바로 윗줄이 아님
	'ArrowOnly.svelte': errors(ARROW, 6, 8, 10, 12, 15),
	'SceneVariable.svelte': errors(SCENE, 2, 3, 4)
};

it('토큰 파일 밖의 색 리터럴과 px 글자 크기, 둥근 모서리와 한쪽 강조선을 함께 건 요소, 링크·단추 글 옆 화살표, --scene-* 선언을 위반 예시에서 잡는다', async () => {
	// 예시가 빠지거나 표에 없는 예시가 생기면 실패한다. 빈 목록으로 통과하지 않는다
	expect(fixtures('bad')).toEqual(Object.keys(BAD).sort());
	expect(fixtures('bad')).toHaveLength(14);
	for (const [name, expected] of Object.entries(BAD)) {
		expect(await lint(read('bad', name), `${TARGET}/${name}`), name).toEqual(
			[...expected].sort((a, b) => a.line - b.line || a.rule.localeCompare(b.rule))
		);
	}

	expect(fixtures('good')).toHaveLength(6);
	for (const name of fixtures('good')) {
		expect(await lint(read('good', name), `${TARGET}/${name}`), name).toEqual([]);
	}
});

it('대상 밖(장면, 플레이어, 테마, CLI 가 만든 부품)에는 걸지 않고, 장면 화면을 포함한 허브 화면에는 모든 규칙을 건다', async () => {
	const svelte = read('bad', 'StyleBlock.svelte');
	const tailwind = read('bad', 'TailwindValues.svelte');
	for (const dir of ['src/scenes/demo', 'src/apps/player', 'src/themes/demo', 'src/hub-ui/ui/button']) {
		expect(await lint(svelte, `${dir}/StyleBlock.svelte`), dir).toEqual([]);
		expect(await lint(tailwind, `${dir}/TailwindValues.svelte`), dir).toEqual([]);
		expect(await lint(read('bad', 'color-literals.css'), `${dir}/x.css`), dir).toEqual([]);
	}
	// 토큰 두 파일은 값을 갖는다. 그 밖의 규칙은 건다
	for (const file of ['src/hub-ui/styles/tokens.css', 'src/hub-ui/styles/theme.css']) {
		expect(await lint(read('bad', 'color-literals.css'), file), file).toEqual([]);
		expect(await lint(read('bad', 'scene-variable.css'), file), file).toEqual(errors(SCENE, 3));
	}
	// 라우트와 슬라이스 화면은 대상이다
	expect(await lint(tailwind, 'src/routes/demo/+page.svelte')).toEqual(BAD['TailwindValues.svelte']);
	expect(await lint(svelte, 'src/slices/demo/Panel.svelte')).toEqual(await lint(svelte, `${TARGET}/StyleBlock.svelte`));

	// 예외로 둔 파일이 없다. 장면 화면도 다른 슬라이스 화면처럼 모든 규칙이 걸린다
	expect(RAW_VALUE_EXCEPTIONS).toEqual([]);
	const sceneList = 'src/slices/scene-catalog/SceneList.svelte';
	expect(await lint(tailwind, sceneList)).toEqual(BAD['TailwindValues.svelte']);
	expect(await lint(svelte, sceneList)).toEqual(await lint(svelte, `${TARGET}/StyleBlock.svelte`));
});

/** n 줄짜리 부품. 마지막 줄 뒤에 줄바꿈이 있다 */
const component = (n: number): string =>
	['<script lang="ts">', ...Array.from({ length: n - 3 }, (_, i) => `\tconst v${i} = ${i};`), '</script>', '<p>{v0}</p>']
		.join('\n')
		.concat('\n');

it('부품 파일이 400줄을 넘으면 경고한다', async () => {
	expect(component(401).split('\n')).toHaveLength(402);
	expect(await lint(component(401), `${TARGET}/Long.svelte`)).toEqual([{ rule: MAX_LINES, line: 401, severity: 'warning' }]);
	expect(await lint(component(400), `${TARGET}/Long.svelte`)).toEqual([]);
	// 대상 밖의 .svelte 는 길이를 보지 않는다
	expect(await lint(component(401), 'src/scenes/demo/Long.svelte')).toEqual([]);
});
