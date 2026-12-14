import path from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';

// 슬라이스의 .test.ts 는 typescript 를 import할 수 없고, 틀린 대입을 리포의 타입 검사에 넣을 수도 없다.
// 그래서 실제 gate.model.ts 를 import하는 가상 소스로 프로그램을 만들어 진단을 읽는다.
const ROOT = path.resolve(import.meta.dirname, '../..');
const MODEL = path.join(ROOT, 'src/slices/presenter-link/gate.model.ts');
const VIRTUAL = path.join(ROOT, 'tests/integration/__gate-types-virtual__.ts');

const diagnose = (source: string): { code: number; line: number }[] => {
	const options: ts.CompilerOptions = {
		strict: true,
		noEmit: true,
		target: ts.ScriptTarget.ESNext,
		module: ts.ModuleKind.ESNext,
		moduleResolution: ts.ModuleResolutionKind.Bundler,
		allowImportingTsExtensions: true,
		types: []
	};
	const host = ts.createCompilerHost(options);
	const { getSourceFile, fileExists, readFile } = host;
	host.getSourceFile = (name, languageVersion, ...rest) =>
		name === VIRTUAL
			? ts.createSourceFile(name, source, languageVersion)
			: getSourceFile.call(host, name, languageVersion, ...rest);
	host.fileExists = (name) => name === VIRTUAL || fileExists.call(host, name);
	host.readFile = (name) => (name === VIRTUAL ? source : readFile.call(host, name));
	const program = ts.createProgram([VIRTUAL], options, host);
	return ts
		.getPreEmitDiagnostics(program)
		.filter((d) => d.file?.fileName === VIRTUAL)
		.map((d) => ({
			code: d.code,
			line: d.file === undefined ? 0 : d.file.getLineAndCharacterOfPosition(d.start ?? 0).line + 1
		}));
};

const HEAD = `import { Accepted, Duplicate, Gate, StaleRestart } from '${MODEL}';\n`;

it('const d: Duplicate = new StaleRestart() 가 그 줄에서 TS2322 다', () => {
	const source = `${HEAD}const ok: Duplicate = new Duplicate();\nconst d: Duplicate = new StaleRestart();\n`;
	expect(diagnose(source)).toEqual([{ code: 2322, line: 3 }]);
});

it('Accepted 와 Gate 도 서로 대입되지 않는다', () => {
	// 필드가 달라 진단 번호는 TS2741(속성 없음)이다. 두 줄 모두 걸리는지만 본다.
	const source = `${HEAD}const g: Gate = new Accepted(Gate.empty());\nconst a: Accepted = Gate.empty();\n`;
	expect(diagnose(source).map((d) => d.line)).toEqual([2, 3]);
});

it('올바른 대입은 진단이 없다', () => {
	const source = `${HEAD}const g: Gate = Gate.empty();\nconst r: Accepted | Duplicate | StaleRestart = new StaleRestart();\n`;
	expect(diagnose(source)).toEqual([]);
});
