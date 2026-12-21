import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { RULES } from './rules.ts';
import { analyze, loadTree, type SourceFile } from './source-files.ts';

const RULE_IDS = [
	'slice-imports',
	'base-imports',
	'wiring-imports',
	'public-face',
	'wiring-logic',
	'role-suffix',
	'role-imports',
	'scene-kit-user',
	'engine-no-svelte',
	'no-discriminant',
	'no-primitive',
	'value-construction',
	'nominal-class',
	'no-escape',
	'unresolved-import',
	'port-data',
	'hub-ui-no-io'
] as const;

const FIXTURES = join(import.meta.dirname, 'fixtures');

type Expected = { rule: string; path: string; line?: number };

const load = (dir: string): SourceFile[] => loadTree(join(FIXTURES, dir));

const caseDirs = (id: string): string[] =>
	readdirSync(join(FIXTURES, id)).filter((name) => statSync(join(FIXTURES, id, name)).isDirectory());

const badDirs = (id: string): string[] =>
	caseDirs(id)
		.filter((name) => name.startsWith('bad'))
		.map((name) => `${id}/${name}`);

const expected = (dir: string): Expected[] => JSON.parse(readFileSync(join(FIXTURES, dir, 'expect.json'), 'utf8'));

describe('아키텍처 규칙', () => {
	it('규칙 목록, RULES 의 열쇠, fixtures 의 폴더 이름이 같은 집합이다', () => {
		const folders = readdirSync(FIXTURES).filter((name) => statSync(join(FIXTURES, name)).isDirectory());
		expect(new Set(Object.keys(RULES))).toEqual(new Set(RULE_IDS));
		expect(new Set(folders)).toEqual(new Set(RULE_IDS));
	});

	it('모든 규칙에 bad 예시가 하나 이상 있고, bad 마다 expect.json 이 있다', () => {
		for (const id of RULE_IDS) {
			expect(badDirs(id).length, id).toBeGreaterThan(0);
			expect(caseDirs(id), id).toContain('good');
			for (const bad of badDirs(id)) {
				expect(existsSync(join(FIXTURES, bad, 'expect.json')), bad).toBe(true);
				expect(expected(bad).length, bad).toBeGreaterThan(0);
				for (const entry of expected(bad)) expect(entry.rule, bad).toBe(id);
			}
		}
	});

	it.each(RULE_IDS)('%s/good 에서 통과한다', (id) => {
		expect(RULES[id](load(`${id}/good`))).toEqual([]);
	});

	// 같은 규칙의 다른 픽스처가 먼저 실패해도 각 경로의 결과를 따로 남긴다.
	for (const id of RULE_IDS) {
		it.each(badDirs(id))('%s 에서 기대한 위반이 걸린다', (bad) => {
			const found = RULES[id](load(bad));
			expect(found, bad).toEqual(expect.arrayContaining(expected(bad).map((e) => expect.objectContaining(e))));
		});
	}

	// bad 예시는 기대한 위반을 포함하는지만 본다. 아래 예시는 더 걸린 것도 없는지(두 번 보고, 엉뚱한 자리) 자리 목록을 그대로 맞춘다
	it.each([
		['hub-ui-no-io', 'hub-ui-no-io/bad-alias'],
		['base-imports', 'base-imports/bad-player-via-screen'],
		['unresolved-import', 'unresolved-import/bad-player-alias']
	] as const)('%s: %s 는 기대한 자리에서만 한 번씩 걸린다', (id, dir) => {
		const where = (list: { path: string; line?: number }[]): string[] =>
			list.map((v) => `${v.path}:${v.line ?? ''}`).sort();
		expect(where(RULES[id](load(dir)))).toEqual(where(expected(dir)));
	});

	it('no-discriminant/good 의 값 클래스는 nominal-class 도 통과한다', () => {
		// 위 루프는 폴더의 규칙 하나만 돌린다
		expect(RULES['nominal-class'](load('no-discriminant/good'))).toEqual([]);
	});
});

// 그 폴더만으로 프로그램을 만들어, 대입이 컴파일되는지 본다
const assignmentErrors = (dir: string): { file: string; line: number }[] => {
	const root = join(FIXTURES, dir);
	const files = loadTree(root)
		.filter((file) => file.path.endsWith('.ts'))
		.map((file) => join(root, file.path));
	const program = ts.createProgram(files, {
		strict: true,
		noEmit: true,
		target: ts.ScriptTarget.ESNext,
		module: ts.ModuleKind.ESNext,
		moduleResolution: ts.ModuleResolutionKind.Bundler,
		allowImportingTsExtensions: true,
		types: []
	});
	return ts
		.getPreEmitDiagnostics(program)
		.filter((diagnostic) => diagnostic.code === 2322 && diagnostic.file !== undefined)
		.map((diagnostic) => {
			const file = diagnostic.file;
			const line = file === undefined ? 0 : file.getLineAndCharacterOfPosition(diagnostic.start ?? 0).line + 1;
			return { file: file === undefined ? '' : file.fileName.slice(root.length + 1), line };
		});
};

// 줄 끝에 `// TS2322` 를 단 줄
const markedLines = (dir: string): { file: string; line: number }[] =>
	loadTree(join(FIXTURES, dir)).flatMap((file) =>
		file.text
			.split('\n')
			.map((text, index) => ({ file: file.path, line: index + 1, text }))
			.filter((entry) => entry.text.trimEnd().endsWith('// TS2322'))
			.map(({ file: path, line }) => ({ file: path, line }))
	);

describe('nominal-class 의 타입 시험', () => {
	it('구조가 같은 두 클래스의 대입이 TS2322 다. 빈 클래스 둘, 비공개 static 만 가진 둘, 비공개 생성자만 가진 둘은 진단이 없어 bad 다', () => {
		const marked = markedLines('nominal-class/good');
		expect(marked.length).toBeGreaterThan(0);
		expect(assignmentErrors('nominal-class/good')).toEqual(marked);

		for (const dir of ['nominal-class/bad-empty', 'nominal-class/bad-static', 'nominal-class/bad-private-constructor']) {
			expect(assignmentErrors(dir), dir).toEqual([]);
			expect(RULES['nominal-class'](load(dir)).length, dir).toBeGreaterThan(0);
		}
	});
});

describe('good fixtures 의 타입', () => {
	// good 이 컴파일되지 않으면 규칙이 통과한 까닭이 타입 오류(any 로 무너진 타입)일 수 있다.
	// nominal-class/good 의 `// TS2322` 줄은 일부러 낸 오류다. .svelte 의 템플릿 진단은 svelte-check 의 몫으로 둔다.
	it.each(RULE_IDS)('%s/good 의 .ts 에 TypeScript 진단이 없다', (id) => {
		const dir = `${id}/good`;
		const marked = new Set(markedLines(dir).map((entry) => `${entry.file}:${entry.line}`));
		const errors = analyze(load(dir))
			.typeErrors()
			.filter((error) => !(error.code === 2322 && marked.has(`${error.path}:${error.line}`)));
		expect(errors).toEqual([]);
	});
});
