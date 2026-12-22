/** 참고 목록의 데이터 선언만 읽는다. TypeScript 모듈을 로드하거나 JS를 만들지 않는다. */
import { posix } from 'node:path';
import ts from 'typescript';

/** 호스트의 함수나 모듈 객체를 값에 싣지 않는다. 생략한 인자는 undefined다. */
type Value = string | number | boolean | undefined | Value[] | Fields;
type Fields = { [key: string]: Value };
type Scope = Map<string, Value>;
type Helper = ts.ArrowFunction | ts.FunctionDeclaration;

/** 지원하지 않는 식에 원문, 주소나 사용자 파일 이름을 싣지 않는다. */
function unsupported(): never {
	throw new Error('참고 목록에서 지원하지 않는 선언이나 식을 발견했습니다.');
}

/** 자료 형식이 예상과 다르면 암묵적으로 문자열이나 수로 바꾸지 않는다. */
function number(value: Value) {
	return typeof value === 'number' && Number.isFinite(value) ? value : unsupported();
}

/** 템플릿과 문자열 합치기에서는 원시값만 글자로 바꾼다. */
function text(value: Value) {
	return typeof value === 'string' || typeof value === 'number' ? String(value) : unsupported();
}

/** 객체 펼침과 구조 분해의 대상에서 배열과 원시값은 제외한다. */
function fields(value: Value) {
	return value && typeof value === 'object' && !Array.isArray(value) ? value : unsupported();
}

/** 선언의 이름과 객체의 문자열 키만 허용한다. */
function key(name: ts.Node) {
	if (ts.isIdentifier(name) || ts.isStringLiteral(name)) return name.text;
	return unsupported();
}

/** 객체의 own property와 배열의 숫자 첨자만 읽고 원형 체인을 따라가지 않는다. */
function property(value: Value, name: string) {
	if (Array.isArray(value)) return /^(0|[1-9]\d*)$/.test(name) ? value[Number(name)] : unsupported();
	const object = fields(value);
	return Object.hasOwn(object, name) ? object[name] : undefined;
}

/** 매개변수와 const에서 객체 구조 분해 및 나머지 필드를 읽는다. */
function bind(scope: Scope, name: ts.BindingName, value: Value) {
	if (ts.isIdentifier(name)) {
		scope.set(name.text, value);
		return;
	}
	if (!ts.isObjectBindingPattern(name)) unsupported();
	const rest = { ...fields(value) };
	for (const part of name.elements) {
		if (part.initializer || !ts.isIdentifier(part.name)) unsupported();
		const field = key(part.propertyName ?? part.name);
		scope.set(part.name.text, part.dotDotDotToken ? rest : property(rest, field));
		delete rest[field];
	}
}

/** 구문 오류에서 복구한 트리는 실제 목록과 달라질 수 있어 읽지 않는다. */
function parseDeclarations(source: string) {
	const file = ts.createSourceFile('input.ts', source, ts.ScriptTarget.Latest, false, ts.ScriptKind.TS);
	if ('parseDiagnostics' in file && Array.isArray(file.parseDiagnostics) && file.parseDiagnostics.length) unsupported();
	return file.statements;
}

/** 프로젝트를 나누기 전의 보드가 속한 프로젝트만 읽는다. 특정 프로젝트 이름을 가정하지 않는다. */
export function legacyBoardKey(source: string) {
	for (const statement of parseDeclarations(source)) {
		if (!ts.isVariableStatement(statement) || !(statement.declarationList.flags & ts.NodeFlags.Const)) continue;
		for (const d of statement.declarationList.declarations) {
			if (ts.isIdentifier(d.name) && d.name.text === 'LEGACY_KEY' && d.initializer && ts.isStringLiteral(d.initializer)) {
				return d.initializer.text;
			}
		}
	}
	throw new Error('이전 판정의 원래 프로젝트를 확인할 수 없습니다.');
}

/** 목록 한 번의 연산량을 공유한다. 중첩된 map·펼침·재귀가 무한히 커지지 않게 한다. */
function operationLimit() {
	let steps = 2_000_000;
	let characters = 32 * 1024 * 1024;
	return (size = 1, length = 0) => {
		steps -= size;
		characters -= length;
		if (steps < 0 || characters < 0) unsupported();
	};
}

/** 같은 모듈의 자료와 도우미를 분리해 함수 자체를 전달하지 않는다. index의 목록 뒤 앱 동작은 읽지 않는다. */
function declarations(
	source: string, index: boolean, load: (path: string) => Fields, charge: ReturnType<typeof operationLimit>
) {
	const constants: Scope = new Map();
	const helpers = new Map<string, Helper>();
	let depth = 0;

	/** 선언된 도우미의 인자를 지역 값에 묶는다. 본문은 const, 조건부 조기 반환·거절, 반환식만 읽는다. */
	function apply(fn: Helper, args: Value[], outer: Scope): Value {
		charge(outer.size + 1);
		const scope = new Map(outer);
		for (const [i, p] of fn.parameters.entries()) {
			let input = p.dotDotDotToken ? args.slice(i) : args[i];
			if (input === undefined && p.initializer) input = readValue(p.initializer, scope);
			bind(scope, p.name, input);
		}
		if (!fn.body) unsupported();
		if (!ts.isBlock(fn.body)) return readValue(fn.body, scope);
		for (const statement of fn.body.statements) {
			if (ts.isVariableStatement(statement) && (statement.declarationList.flags & ts.NodeFlags.Const)) {
				for (const d of statement.declarationList.declarations) {
					if (!d.initializer) unsupported();
					bind(scope, d.name, readValue(d.initializer, scope));
				}
				continue;
			}
			let current = statement;
			if (ts.isIfStatement(statement) && !statement.elseStatement) {
				if (!readValue(statement.expression, scope)) continue;
				current = statement.thenStatement;
			}
			if (!ts.isReturnStatement(current) || !current.expression) unsupported();
			return readValue(current.expression, scope);
		}
		return unsupported();
	}

	/** 정해진 배열 연산은 이 판독기가 만든 배열에만 적용한다. 소스가 내놓은 메서드를 호출하지 않는다. */
	function call(node: ts.CallExpression, scope: Scope): Value {
		const target = node.expression;
		const args = node.arguments;
		const arg = (i: number) => readValue(args[i], scope);
		if (ts.isIdentifier(target)) {
			if (target.text === 'String') return text(arg(0));
			const helper = helpers.get(target.text);
			if (!helper) unsupported();
			return apply(helper, args.map((item) => readValue(item, scope)), constants);
		}
		if (!ts.isPropertyAccessExpression(target)) unsupported();
		const method = target.name.text;
		const owner = target.expression;
		if (ts.isIdentifier(owner) && owner.text === 'Math') {
			if (method === 'round') return Math.round(number(arg(0)));
			if (method === 'max') return Math.max(number(arg(0)), number(arg(1)));
			unsupported();
		}
		if (ts.isIdentifier(owner) && owner.text === 'Array' && method === 'from') {
			const length = number(fields(arg(0)).length);
			const fn = args[1];
			if (!Number.isSafeInteger(length) || length < 0 || length > 10_000 || !fn || !ts.isArrowFunction(fn)) unsupported();
			charge(length);
			return Array.from({ length }, (_, i) => apply(fn, [undefined, i], scope));
		}
		const value = readValue(owner, scope);
		if (value === undefined && target.questionDotToken) return undefined;
		if (typeof value === 'string') {
			if (method === 'startsWith') return value.startsWith(text(arg(0)));
			if (method === 'padStart') {
				const length = number(arg(0));
				if (!Number.isSafeInteger(length) || length < 0 || length > 128) unsupported();
				return value.padStart(length, text(arg(1)));
			}
		}
		if (!Array.isArray(value)) unsupported();
		charge(value.length);
		if (method === 'indexOf') return value.indexOf(arg(0));
		const fn = args[0];
		if (!fn || !ts.isArrowFunction(fn)) unsupported();
		const each = (item: Value, index: number) => apply(fn, [item, index], scope);
		if (method === 'map') return value.map(each);
		if (method === 'find') return value.find(each);
		if (method === 'sort') return [...value].sort((a, b) => number(apply(fn, [a, b], scope)));
		if (method === 'flatMap') return value.flatMap((item, i) => {
			const result = each(item, i);
			if (Array.isArray(result)) charge(result.length);
			return result;
		});
		return unsupported();
	}

	/** 순서와 캡처 번호 계산에 실제로 쓰는 연산자만 허용한다. */
	function binary(node: ts.BinaryExpression, scope: Scope): Value {
		const a = readValue(node.left, scope);
		const op = node.operatorToken.kind;
		if (op === ts.SyntaxKind.QuestionQuestionToken) return a ?? readValue(node.right, scope);
		if (op === ts.SyntaxKind.BarBarToken) return a || readValue(node.right, scope);
		const b = readValue(node.right, scope);
		if (op === ts.SyntaxKind.EqualsEqualsEqualsToken) return a === b;
		if (op === ts.SyntaxKind.PlusToken) {
			if (typeof a === 'number' && typeof b === 'number') return a + b;
			charge(1, text(a).length + text(b).length);
			return text(a) + text(b);
		}
		if (op === ts.SyntaxKind.MinusToken) return number(a) - number(b);
		if (op === ts.SyntaxKind.AsteriskToken) return number(a) * number(b);
		if (op === ts.SyntaxKind.SlashToken) return number(a) / number(b);
		if (op === ts.SyntaxKind.LessThanEqualsToken) return number(a) <= number(b);
		return unsupported();
	}

	/** 재귀 깊이를 제한하고 모듈 전역·함수 인자 이외의 식별자는 거절한다. */
	function readValue(node: ts.Expression, scope: Scope): Value {
		charge();
		if (!node || ++depth > 100) unsupported();
		try {
			return expression(node, scope);
		} finally {
			depth--;
		}
	}

	/** 타입 표기를 벗기고 명시적으로 허용한 자료 구성식만 읽는다. */
	function expression(node: ts.Expression, scope: Scope): Value {
		if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) {
			return readValue(node.expression, scope);
		}
		if (ts.isIdentifier(node)) {
			if (node.text !== 'undefined' && !scope.has(node.text)) unsupported();
			return scope.get(node.text);
		}
		if (ts.isStringLiteralLike(node)) return node.text;
		if (ts.isNumericLiteral(node)) return number(Number(node.text));
		if (node.kind === ts.SyntaxKind.TrueKeyword || node.kind === ts.SyntaxKind.FalseKeyword) return node.kind === ts.SyntaxKind.TrueKeyword;
		if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) return !readValue(node.operand, scope);
		if (ts.isCallExpression(node)) return call(node, scope);
		if (ts.isBinaryExpression(node)) return binary(node, scope);
		if (ts.isConditionalExpression(node)) return readValue(readValue(node.condition, scope) ? node.whenTrue : node.whenFalse, scope);
		if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
			const receiver = readValue(node.expression, scope);
			if (receiver === undefined && node.questionDotToken) return undefined;
			return property(receiver, ts.isPropertyAccessExpression(node) ? node.name.text : text(readValue(node.argumentExpression, scope)));
		}
		if (ts.isTemplateExpression(node)) {
			let value = node.head.text;
			for (const span of node.templateSpans) {
				const entry = text(readValue(span.expression, scope));
				charge(1, entry.length + span.literal.text.length);
				value += entry + span.literal.text;
			}
			return value;
		}
		if (ts.isArrayLiteralExpression(node)) {
			const list: Value[] = [];
			for (const item of node.elements) {
				if (ts.isSpreadElement(item)) {
					const added = readValue(item.expression, scope);
					if (!Array.isArray(added)) unsupported();
					charge(added.length);
					for (const value of added) list.push(value);
				} else list.push(readValue(item, scope));
			}
			return list;
		}
		if (ts.isObjectLiteralExpression(node)) {
			const entries = new Map<string, Value>();
			for (const prop of node.properties) {
				if (ts.isSpreadAssignment(prop)) {
					const source = Object.entries(fields(readValue(prop.expression, scope)));
					charge(source.length);
					for (const [name, value] of source) entries.set(name, value);
				} else if (ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop)) {
					const name = key(prop.name);
					if (entries.has(name) || name === '__proto__') unsupported();
					entries.set(name, readValue(ts.isPropertyAssignment(prop) ? prop.initializer : prop.name, scope));
				} else unsupported();
			}
			return Object.fromEntries(entries);
		}
		return unsupported();
	}

	const result = new Map<string, Value>();
	for (const statement of parseDeclarations(source)) {
		if (ts.isImportDeclaration(statement)) {
			const clause = statement.importClause;
			const names = clause?.namedBindings;
			if (!names || clause.isTypeOnly || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
			const spec = statement.moduleSpecifier.text;
			if (index && !spec.startsWith('.')) continue;
			const imported = load(spec);
			if (ts.isNamespaceImport(names)) constants.set(names.name.text, imported);
			else for (const entry of names.elements) {
				if (!entry.isTypeOnly) constants.set(entry.name.text, property(imported, key(entry.propertyName ?? entry.name)));
			}
		} else if (ts.isFunctionDeclaration(statement) && statement.name) {
			helpers.set(statement.name.text, statement);
		} else if (ts.isVariableStatement(statement)) {
			const exported = statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
			for (const d of statement.declarationList.declarations) {
				if (!ts.isIdentifier(d.name) || !d.initializer || !(statement.declarationList.flags & ts.NodeFlags.Const)) unsupported();
				const name = d.name.text;
				if (ts.isArrowFunction(d.initializer)) helpers.set(name, d.initializer);
				else {
					const value = readValue(d.initializer, constants);
					constants.set(name, value);
					if (exported) result.set(name, value);
					if (index && name === 'library' && exported) return { library: value };
				}
			}
		}
	}
	return Object.fromEntries(result);
}

/** index의 import 순서와 별개로 library 배열의 펼침 순서가 원본 순서다. 파일을 훑어 합치지 않는다. */
export function staticCatalog(read: (relative: string) => string) {
	const cache = new Map<string, Fields>();
	const charge = operationLimit();
	const loading = new Set<string>();
	/** 정해진 목록 모듈만 한 번씩 읽는다. 외부 패키지, 절대 경로, 순환과 깊은 참조는 거절한다. */
	function load(file: string): Fields {
		const prior = cache.get(file);
		if (prior) return prior;
		if (loading.has(file) || loading.size >= 16 || cache.size >= 256 ||
			!/^((index|sets|sources)|items\/[a-zA-Z0-9_-]+)\.ts$/.test(file)) unsupported();
		loading.add(file);
		const result = declarations(read(file), file === 'index.ts', (spec) => {
			if (!/^\.{1,2}\//.test(spec)) unsupported();
			return load(posix.join(posix.dirname(file), spec.replace(/\.js$/, '.ts')));
		}, charge);
		cache.set(file, result);
		loading.delete(file);
		return result;
	}
	const result = { items: load('index.ts').library, sets: load('sets.ts').sets, sources: load('sources.ts').sources };
	/** 상수 하나를 여러 번 참조한 경우에도 실제로 검사할 목록의 크기를 센다. */
	function measure(value: Value, depth = 0) {
		if (depth > 40) unsupported();
		charge(1, typeof value === 'string' ? value.length : 0);
		if (value && typeof value === 'object') {
			for (const child of Object.values(value)) measure(child, depth + 1);
		}
	}
	measure(result);
	return result;
}
