import { readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';

// 발표자 조작(Next, Prev, GoTo, ResetClock)을 글자로 바꾸는 두 자리는 빠짐없이 매칭한다.
// 조작이 하나 늘면 그 두 자리에서 컴파일이 실패해야 한다. 실제 두 파일을 그대로 두고 command.model.ts 만 조작 하나를
// 더한 글로 바꿔 끼운 프로그램을 만들어 진단을 읽는다.
const ROOT = path.resolve(import.meta.dirname, '../..');
const SLICE = path.join(ROOT, 'src/slices/presenter-link');
const MODEL = path.join(SLICE, 'command.model.ts');
const MATCHERS = [path.join(SLICE, 'link.wire.ts'), path.join(SLICE, 'opener.client.ts')];

const diagnose = (model: string): { file: string; code: number; line: string }[] => {
	const options: ts.CompilerOptions = {
		strict: true,
		noEmit: true,
		skipLibCheck: true,
		target: ts.ScriptTarget.ESNext,
		module: ts.ModuleKind.ESNext,
		moduleResolution: ts.ModuleResolutionKind.Bundler,
		allowImportingTsExtensions: true,
		lib: ['lib.esnext.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'],
		types: []
	};
	const host = ts.createCompilerHost(options);
	const { getSourceFile, readFile } = host;
	const isModel = (name: string): boolean => path.resolve(name) === MODEL;
	host.readFile = (name) => (isModel(name) ? model : readFile.call(host, name));
	host.getSourceFile = (name, languageVersion, ...rest) =>
		isModel(name) ? ts.createSourceFile(name, model, languageVersion) : getSourceFile.call(host, name, languageVersion, ...rest);
	const program = ts.createProgram(MATCHERS, options, host);
	return ts.getPreEmitDiagnostics(program).flatMap((d) => {
		const file = d.file;
		if (file === undefined || !MATCHERS.includes(path.resolve(file.fileName))) return [];
		const { line } = file.getLineAndCharacterOfPosition(d.start ?? 0);
		const text = file.text.split('\n')[line] ?? '';
		return [{ file: path.basename(file.fileName), code: d.code, line: text.trim() }];
	});
};

const original = readFileSync(MODEL, 'utf8');

it('지금의 조작으로는 두 파일에 진단이 없다', () => {
	expect(diagnose(original)).toEqual([]);
});

it('조작이 하나 늘면 link.wire.ts 와 opener.client.ts 의 매칭이 그 자리에서 TS2322 로 실패한다', () => {
	// 조작이 늘어도 시험을 고치지 않게 첫 조작 앞에 하나를 더한다.
	const union = 'readonly action: Next |';
	expect(original).toContain(union);
	const widened = `${original.replace(union, `${union} Pause |`)}\nexport class Pause {\n\tdeclare private readonly nominal: void;\n}\n`;
	const found = diagnose(widened);
	expect(found.map((d) => [d.file, d.code])).toEqual([
		['link.wire.ts', 2322],
		['opener.client.ts', 2322]
	]);
	for (const d of found) expect(d.line).toMatch(/: never = /);
});
