// 슬라이스 구조와 타입 규칙(Handbook 「구조와 불변식」, ADR-0019, ADR-0021).
// 규칙은 모두 파일 목록을 받아 위반 목록을 돌려준다. 그래프와 타입 검사기는 source-files.ts 가 만든다.
import ts from 'typescript';
import {
	analyze,
	ENGINE_SLICES,
	isHubUi,
	isPlatform,
	isSceneKit,
	isServerOnly,
	isShellFile,
	isSliceFace,
	roleOf,
	sliceOf,
	walkSvelte,
	type Analysis,
	type Edge,
	type Role,
	type SourceFile
} from './source-files.ts';

export type { SourceFile } from './source-files.ts';
export type Violation = { rule: string; path: string; line: number; message: string };
export type Rule = (files: SourceFile[]) => Violation[];

const uniq = (list: Violation[]): Violation[] => {
	const seen = new Set<string>();
	return list.filter((v) => {
		const key = `${v.path}:${v.line}:${v.message}`;
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
};

const lineOf = (sf: ts.SourceFile, node: ts.Node): number =>
	sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;

const sliceCode = (a: Analysis): string[] => a.code.filter((p) => sliceOf(p) !== null);

/**
 * 간선 하나에서 출발해 그래프를 따라간다. hit 인 파일에 닿으면 그 경로를, 아니면 null 을 돌려준다.
 * pass 가 거짓인 파일에서는 더 따라가지 않는다.
 */
const trace = (
	a: Analysis,
	edge: Edge,
	hit: (p: string) => boolean,
	pass: (p: string) => boolean
): string[] | null => {
	if (edge.target.kind !== 'repo') return null;
	const queue: string[][] = [[edge.target.path]];
	const seen = new Set<string>([edge.from]);
	while (queue.length > 0) {
		const chain = queue.shift() ?? [];
		const current = chain[chain.length - 1] ?? '';
		if (seen.has(current)) continue;
		seen.add(current);
		if (hit(current)) return chain;
		if (!pass(current)) continue;
		for (const next of a.edges(current)) {
			if (next.target.kind === 'repo' && !seen.has(next.target.path)) queue.push([...chain, next.target.path]);
		}
	}
	return null;
};

const via = (from: string, chain: string[]): string => [from, ...chain].join(' → ');

// ---------- import 경계 ----------

const sliceImports: Rule = (files) => {
	const a = analyze(files);
	const out: Violation[] = [];
	for (const p of sliceCode(a)) {
		const own = sliceOf(p);
		for (const edge of a.edges(p)) {
			// 다른 슬라이스에 닿으면 멈추고, 제 슬라이스의 파일은 그 파일에서 따로 본다
			const chain = trace(
				a,
				edge,
				(q) => sliceOf(q) !== null && sliceOf(q) !== own,
				(q) => sliceOf(q) === null
			);
			if (chain !== null) {
				out.push({
					rule: 'slice-imports',
					path: p,
					line: edge.line,
					message: `다른 슬라이스로 가는 import: ${via(p, chain)}`
				});
			}
		}
	}
	return uniq(out);
};

const baseImports: Rule = (files) => {
	const a = analyze(files);
	const out: Violation[] = [];
	for (const p of a.code.filter((q) => isPlatform(q) || isSceneKit(q))) {
		for (const edge of a.edges(p)) {
			if (edge.target.kind !== 'repo') continue;
			const t = edge.target.path;
			if (sliceOf(t) !== null) {
				out.push({ rule: 'base-imports', path: p, line: edge.line, message: `기반이 슬라이스를 import한다: ${t}` });
			} else if (isPlatform(p) && a.isWiring(t)) {
				out.push({ rule: 'base-imports', path: p, line: edge.line, message: `platform 이 배선을 import한다: ${t}` });
			}
		}
	}
	return uniq(out);
};

const wiringImports: Rule = (files) => {
	const a = analyze(files);
	const out: Violation[] = [];
	for (const p of a.code.filter((q) => a.isWiring(q))) {
		for (const edge of a.edges(p)) {
			if (edge.target.kind !== 'repo') continue;
			const t = edge.target.path;
			if (sliceOf(t) !== null && !isSliceFace(t)) {
				out.push({
					rule: 'wiring-imports',
					path: p,
					line: edge.line,
					message: `배선이 슬라이스의 공개 면이 아닌 파일을 import한다: ${t}`
				});
			}
		}
	}
	return uniq(out);
};

const publicFace: Rule = (files) => {
	const a = analyze(files);
	const out: Violation[] = [];
	const report = (p: string, edge: Edge, chain: string[], what: string): void => {
		out.push({ rule: 'public-face', path: p, line: edge.line, message: `${what}: ${via(p, chain)}` });
	};
	// index.ts 에서 서버 코드로 닿는 경로
	for (const p of a.code.filter((q) => isSliceFace(q) && q.endsWith('/index.ts'))) {
		for (const edge of a.edges(p)) {
			const chain = trace(a, edge, isServerOnly, () => true);
			if (chain !== null) report(p, edge, chain, 'index.ts 에서 서버 코드로 닿는다');
		}
	}
	// 브라우저 진입점에서 서버 면이나 platform 으로 닿는 경로. 다른 배선과 .svelte 를 거치는 길도 따라간다.
	for (const p of a.browserEntries()) {
		for (const edge of a.edges(p)) {
			const chain = trace(a, edge, isServerOnly, () => true);
			if (chain !== null) report(p, edge, chain, '브라우저 진입점에서 서버 코드로 닿는다');
		}
	}
	// 셸과 그 폴더의 파일은 슬라이스에서 index.ts 만 import한다
	for (const p of a.code.filter(isShellFile)) {
		for (const edge of a.edges(p)) {
			if (edge.target.kind !== 'repo') continue;
			const t = edge.target.path;
			if (sliceOf(t) !== null && !(isSliceFace(t) && t.endsWith('/index.ts'))) {
				report(p, edge, [t], '셸이 슬라이스의 index.ts 가 아닌 파일을 import한다');
			}
		}
	}
	return uniq(out);
};

// ---------- 배선의 로직 ----------

const LOGIC: [ts.SyntaxKind, string][] = [
	[ts.SyntaxKind.IfStatement, 'if'],
	[ts.SyntaxKind.SwitchStatement, 'switch'],
	[ts.SyntaxKind.ConditionalExpression, '삼항 연산'],
	[ts.SyntaxKind.ForStatement, 'for'],
	[ts.SyntaxKind.ForInStatement, 'for…in'],
	[ts.SyntaxKind.ForOfStatement, 'for…of'],
	[ts.SyntaxKind.WhileStatement, 'while'],
	[ts.SyntaxKind.DoStatement, 'do…while'],
	[ts.SyntaxKind.TryStatement, 'try'],
	[ts.SyntaxKind.ClassDeclaration, '클래스 선언'],
	[ts.SyntaxKind.ClassExpression, '클래스 선언']
];

const wiringLogic: Rule = (files) => {
	const a = analyze(files);
	const out: Violation[] = [];
	const kinds = new Map(LOGIC);
	for (const p of a.code.filter((q) => a.isWiring(q))) {
		const sf = a.parsed(p);
		const visit = (node: ts.Node): void => {
			const what = kinds.get(node.kind);
			if (what !== undefined) {
				out.push({ rule: 'wiring-logic', path: p, line: lineOf(sf, node), message: `배선에 로직이 있다: ${what}` });
			}
			ts.forEachChild(node, visit);
		};
		visit(sf);
		// 템플릿의 블록: {#if}, {#each}, {#await}. 템플릿 식(삼항, 처리기 안의 if)은 위의 TypeScript 읽기가 본다.
		const blocks = new Map([
			['IfBlock', '{#if}'],
			['EachBlock', '{#each}'],
			['AwaitBlock', '{#await}']
		]);
		walkSvelte(a.svelteTemplate(p), (node) => {
			const what = blocks.get(node.type);
			if (what !== undefined) {
				const line = sf.getLineAndCharacterOfPosition(node.start).line + 1;
				out.push({ rule: 'wiring-logic', path: p, line, message: `배선 .svelte 에 로직이 있다: ${what}` });
			}
		});
	}
	return uniq(out);
};

// ---------- 역할 접미사 ----------

const roleSuffix: Rule = (files) =>
	files
		.filter((file) => sliceOf(file.path) !== null && roleOf(file.path) === null)
		.map((file) => ({
			rule: 'role-suffix',
			path: file.path,
			line: 1,
			message: '슬라이스 안의 파일에 역할 접미사가 없다'
		}));

const SHARED: Role[] = ['values', 'model', 'decide', 'wire', 'ports'];
const BROWSER: Role[] = ['client', 'svelte', 'svelte-ts'];
const ALL_ROLES: Role[] = [...SHARED, ...BROWSER, 'server', 'index', 'index-server', 'test'];

// 같은 슬라이스 안에서 import할 수 있는 역할(Handbook 「역할 접미사」)
const SAME_SLICE: Record<Role, Role[]> = {
	values: ['values'],
	model: ['values', 'model'],
	decide: ['values', 'model', 'decide'],
	wire: ['values', 'model', 'decide'],
	server: ['server', ...SHARED],
	client: [...BROWSER, ...SHARED],
	svelte: [...BROWSER, ...SHARED],
	'svelte-ts': [...BROWSER, ...SHARED],
	ports: ['model', 'values'],
	index: [...BROWSER, ...SHARED],
	'index-server': ALL_ROLES,
	test: ALL_ROLES
};

type Outside = { builtin: boolean; packages: (name: string) => boolean };
const NONE: Outside = { builtin: false, packages: () => false };
const ANY_PACKAGE = (): boolean => true;

// 바깥 패키지와 Node 내장 모듈(ADR-0021). SvelteKit 이 내주는 모듈은 패키지로 본다.
const OUTSIDE: Record<Role, Outside> = {
	values: NONE,
	model: NONE,
	decide: NONE,
	ports: NONE,
	index: NONE,
	wire: { builtin: false, packages: (name) => name === 'valibot' },
	server: { builtin: true, packages: ANY_PACKAGE },
	'index-server': { builtin: true, packages: ANY_PACKAGE },
	client: { builtin: false, packages: ANY_PACKAGE },
	svelte: { builtin: false, packages: ANY_PACKAGE },
	'svelte-ts': { builtin: false, packages: ANY_PACKAGE },
	test: { builtin: false, packages: (name) => name === 'vitest' }
};

const roleImports: Rule = (files) => {
	const a = analyze(files);
	const out: Violation[] = [];
	for (const p of sliceCode(a)) {
		const role = roleOf(p);
		const own = sliceOf(p);
		if (role === null || own === null) continue;
		for (const edge of a.edges(p)) {
			const t = edge.target;
			const bad = (message: string): void => {
				out.push({ rule: 'role-imports', path: p, line: edge.line, message: `${message}: ${edge.spec}` });
			};
			if (t.kind === 'repo') {
				const target = t.path;
				if (sliceOf(target) === own) {
					const targetRole = roleOf(target);
					if (targetRole !== null && !SAME_SLICE[role].includes(targetRole)) {
						bad(`${role} 역할이 같은 슬라이스의 ${targetRole} 역할을 import한다`);
					}
				} else if (sliceOf(target) !== null || isSceneKit(target)) {
					// 다른 슬라이스는 slice-imports, scene-kit 은 scene-kit-user 가 본다
				} else if (isPlatform(target)) {
					if (role !== 'server' && role !== 'index-server') bad(`${role} 역할은 platform 을 import하지 않는다`);
				} else if (isHubUi(target)) {
					const screen = role === 'svelte' || role === 'svelte-ts';
					if (!screen || ENGINE_SLICES.includes(own)) bad('hub-ui 는 엔진이 아닌 슬라이스의 화면 파일만 import한다');
				} else {
					bad(`역할 표에 없는 리포 안의 대상을 import한다(${target})`);
				}
			} else if (t.kind === 'builtin') {
				if (!OUTSIDE[role].builtin) bad(`${role} 역할은 Node 내장 모듈을 import하지 않는다`);
			} else if (t.kind === 'package' || t.kind === 'kit') {
				const name = t.kind === 'package' ? t.name : edge.spec;
				if (!OUTSIDE[role].packages(name)) bad(`${role} 역할이 허락하지 않은 패키지`);
			}
		}
	}
	return uniq(out);
};

const sceneKitUser: Rule = (files) => {
	const a = analyze(files);
	const out: Violation[] = [];
	for (const p of sliceCode(a)) {
		for (const edge of a.edges(p)) {
			// 적힌 이름이 아니라 풀린 파일로 본다
			if (edge.target.kind !== 'repo' || !isSceneKit(edge.target.path)) continue;
			if (sliceOf(p) !== 'stage') {
				out.push({
					rule: 'scene-kit-user',
					path: p,
					line: edge.line,
					message: 'scene-kit 을 import하는 슬라이스는 stage 뿐이다'
				});
			} else if (edge.target.path !== 'src/scene-kit/index.ts') {
				out.push({
					rule: 'scene-kit-user',
					path: p,
					line: edge.line,
					message: `stage 는 scene-kit 의 공개 진입점만 import한다: ${edge.target.path}`
				});
			}
		}
	}
	return uniq(out);
};

const engineNoSvelte: Rule = (files) => {
	const a = analyze(files);
	const out: Violation[] = [];
	const engine = (p: string): boolean => ENGINE_SLICES.includes(sliceOf(p) ?? '');
	for (const file of files.filter((f) => engine(f.path))) {
		if (file.path.endsWith('.svelte') || file.path.endsWith('.svelte.ts')) {
			out.push({
				rule: 'engine-no-svelte',
				path: file.path,
				line: 1,
				message: '엔진 슬라이스에 .svelte·.svelte.ts 파일이 있다'
			});
		}
	}
	for (const p of a.code.filter(engine)) {
		for (const edge of a.edges(p)) {
			if (edge.target.kind === 'package' && edge.target.name === 'svelte') {
				out.push({
					rule: 'engine-no-svelte',
					path: p,
					line: edge.line,
					message: `엔진 슬라이스가 svelte 를 import한다: ${edge.spec}`
				});
			}
		}
	}
	return uniq(out);
};

// ---------- 타입 모델링 ----------

const typeFiles = (a: Analysis, roles: Role[]): { path: string; sf: ts.SourceFile }[] =>
	sliceCode(a)
		.filter((p) => {
			const role = roleOf(p);
			return !p.endsWith('.svelte') && role !== null && roles.includes(role);
		})
		.flatMap((p) => {
			const sf = a.programFile(p);
			return sf === undefined ? [] : [{ path: p, sf }];
		});

const hasModifier = (node: ts.Node, kind: ts.SyntaxKind): boolean =>
	ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((m) => m.kind === kind);

type Field = { node: ts.Node; name: string };

/** 데이터 필드. 값 없이 declare 로만 선언한 비공개 표식은 빼고, 생성자 매개변수 필드는 넣는다. */
const dataFields = (container: ts.Node): Field[] => {
	const nameOf = (name: ts.PropertyName | ts.BindingName): string =>
		ts.isIdentifier(name) || ts.isPrivateIdentifier(name) || ts.isStringLiteral(name)
			? name.text.replace(/^#/, '')
			: '';
	if (ts.isClassLike(container)) {
		const fields: Field[] = [];
		for (const member of container.members) {
			if (ts.isPropertyDeclaration(member) && !hasModifier(member, ts.SyntaxKind.StaticKeyword)) {
				const marker =
					hasModifier(member, ts.SyntaxKind.DeclareKeyword) &&
					hasModifier(member, ts.SyntaxKind.PrivateKeyword) &&
					member.initializer === undefined;
				if (!marker) fields.push({ node: member, name: nameOf(member.name) });
			}
			if (ts.isConstructorDeclaration(member)) {
				for (const param of member.parameters) {
					if (ts.isParameterPropertyDeclaration(param, member)) fields.push({ node: param, name: nameOf(param.name) });
				}
			}
		}
		return fields;
	}
	if (ts.isInterfaceDeclaration(container) || ts.isTypeLiteralNode(container)) {
		return container.members
			.filter((m) => ts.isPropertySignature(m))
			.map((m) => ({ node: m, name: nameOf(m.name) }));
	}
	return [];
};

const fieldType = (checker: ts.TypeChecker, field: Field): ts.Type => {
	const name = ts.isPropertyDeclaration(field.node) || ts.isParameter(field.node) || ts.isPropertySignature(field.node)
		? field.node.name
		: undefined;
	const symbol = name === undefined ? undefined : checker.getSymbolAtLocation(name);
	return symbol === undefined
		? checker.getTypeAtLocation(field.node)
		: checker.getTypeOfSymbolAtLocation(symbol, field.node);
};

const withoutNullish = (t: ts.Type): ts.Type[] =>
	(t.isUnion() ? t.types : [t]).filter((m) => (m.flags & (ts.TypeFlags.Null | ts.TypeFlags.Undefined)) === 0);

const isStringLiteralUnion = (t: ts.Type): boolean => {
	const parts = withoutNullish(t);
	return parts.length > 0 && parts.every((m) => (m.flags & ts.TypeFlags.StringLiteral) !== 0);
};

const isBooleanType = (t: ts.Type): boolean => {
	const parts = withoutNullish(t);
	return parts.length > 0 && parts.every((m) => (m.flags & (ts.TypeFlags.BooleanLiteral | ts.TypeFlags.Boolean)) !== 0);
};

const DISCRIMINANTS = ['status', 'kind', 'type', 'reason', 'code'];

const isContainer = (node: ts.Node): boolean =>
	ts.isClassLike(node) || ts.isInterfaceDeclaration(node) || ts.isTypeLiteralNode(node);

/**
 * 선언 없이 생긴 객체 타입(추론한 객체 리터럴, Record 같은 매핑 타입)인지.
 * 클래스 인스턴스와 이름 붙은 interface 는 제 선언에서 따로 보므로 들어가지 않는다.
 */
const isStructuralObject = (t: ts.Type): t is ts.ObjectType => {
	if ((t.flags & ts.TypeFlags.Object) === 0) return false;
	const flags = (t as ts.ObjectType).objectFlags;
	const anonymous = ts.ObjectFlags.Anonymous | ts.ObjectFlags.Mapped | ts.ObjectFlags.ObjectLiteral | ts.ObjectFlags.ReverseMapped;
	if ((flags & anonymous) === 0 || (flags & ts.ObjectFlags.Class) !== 0) return false;
	return t.getCallSignatures().length === 0 && t.getConstructSignatures().length === 0;
};

/** 타입 안에서 만나는 익명 객체 타입. union·배열·튜플·익명 객체의 속성을 따라 내려간다. */
const structuralObjects = (checker: ts.TypeChecker, t: ts.Type, seen = new Set<ts.Type>()): ts.ObjectType[] => {
	if (seen.has(t)) return [];
	seen.add(t);
	if (t.isUnionOrIntersection()) return t.types.flatMap((m) => structuralObjects(checker, m, seen));
	if (checker.isArrayType(t) || checker.isTupleType(t)) {
		return typeArgs(checker, t).flatMap((m) => structuralObjects(checker, m, seen));
	}
	if (!isStructuralObject(t)) return [];
	const inner = checker.getPropertiesOfType(t).flatMap((prop) => structuralObjects(checker, checker.getTypeOfSymbol(prop), seen));
	return [t, ...inner];
};

/** 모듈과 클래스 수준의 시그니처(함수 몸체 안의 지역 콜백은 빼고). 매개변수와 반환의 타입을 돌려준다. */
const signatureTypes = (checker: ts.TypeChecker, sf: ts.SourceFile): { node: ts.Node; type: ts.Type }[] => {
	const found: { node: ts.Node; type: ts.Type }[] = [];
	const visit = (node: ts.Node): void => {
		if (ts.isFunctionLike(node)) {
			for (const param of node.parameters) found.push({ node: param, type: checker.getTypeAtLocation(param) });
			const signature = ts.isConstructorDeclaration(node) ? undefined : checker.getSignatureFromDeclaration(node);
			if (signature !== undefined) found.push({ node, type: checker.getReturnTypeOfSignature(signature) });
			return;
		}
		if (ts.isPropertyDeclaration(node) || ts.isVariableDeclaration(node)) {
			if (node.initializer === undefined || !ts.isFunctionLike(node.initializer)) {
				found.push({ node, type: checker.getTypeAtLocation(node) });
			}
		}
		ts.forEachChild(node, visit);
	};
	visit(sf);
	return found;
};

const noDiscriminant: Rule = (files) => {
	const a = analyze(files);
	const out: Violation[] = [];
	for (const { path: p, sf } of typeFiles(a, ['values', 'model', 'decide'])) {
		const checker = a.checker();
		const values = roleOf(p) === 'values';
		const bad = (node: ts.Node, message: string): void => {
			out.push({ rule: 'no-discriminant', path: p, line: lineOf(sf, node), message });
		};
		// 추론한 익명 객체의 판별 필드. 속성 선언이 이 파일에 있으면 그 줄, 아니면 시그니처의 줄에 단다.
		for (const { node, type } of signatureTypes(checker, sf)) {
			for (const object of structuralObjects(checker, type)) {
				for (const prop of checker.getPropertiesOfType(object)) {
					if (!DISCRIMINANTS.includes(prop.getName())) continue;
					const own = (prop.declarations ?? []).find((d) => d.getSourceFile() === sf);
					bad(own ?? node, `판별 필드가 있다: ${prop.getName()}`);
				}
			}
		}
		const visit = (node: ts.Node): void => {
			if (ts.isEnumDeclaration(node)) bad(node, `enum 을 쓴다: ${node.name.text}`);
			if (isContainer(node)) {
				const fields = dataFields(node);
				for (const field of fields) {
					if (DISCRIMINANTS.includes(field.name)) {
						bad(field.node, `판별 필드가 있다: ${field.name}`);
						continue;
					}
					const t = fieldType(checker, field);
					// 값 클래스가 boolean 하나나 문자열 union 하나만 감싼 것은 값의 범위다
					const alone = values && fields.length === 1;
					if (isStringLiteralUnion(t) && !alone) bad(field.node, `문자열 리터럴 union 필드가 있다: ${field.name}`);
					else if (isBooleanType(t) && !alone) bad(field.node, `boolean 필드가 있다: ${field.name}`);
				}
			}
			ts.forEachChild(node, visit);
		};
		visit(sf);
	}
	return uniq(out);
};

const isTypeReference = (t: ts.Type): t is ts.TypeReference =>
	(t.flags & ts.TypeFlags.Object) !== 0 && ((t as ts.ObjectType).objectFlags & ts.ObjectFlags.Reference) !== 0;

const typeArgs = (checker: ts.TypeChecker, t: ts.Type): readonly ts.Type[] =>
	isTypeReference(t) ? checker.getTypeArguments(t) : [];

// 리포 밖(lib, 설치된 패키지)에서 선언한 이름인지
const isOutsideSymbol = (a: Analysis, symbol: ts.Symbol | undefined): boolean =>
	(symbol?.declarations ?? []).some((d) => a.pathOf(d.getSourceFile()) === null);

const PRIMITIVE =
	ts.TypeFlags.String |
	ts.TypeFlags.Number |
	ts.TypeFlags.Boolean |
	ts.TypeFlags.BigInt |
	ts.TypeFlags.StringLiteral |
	ts.TypeFlags.NumberLiteral |
	ts.TypeFlags.BooleanLiteral |
	ts.TypeFlags.BigIntLiteral |
	ts.TypeFlags.TemplateLiteral |
	ts.TypeFlags.StringMapping;

/** string·number·boolean·Date 와 그 배열·Record·Map·Set */
const containsPrimitive = (a: Analysis, t: ts.Type, seen = new Set<ts.Type>()): boolean => {
	const checker = a.checker();
	if ((t.flags & PRIMITIVE) !== 0) return true;
	if (t.isUnionOrIntersection()) return t.types.some((m) => containsPrimitive(a, m, seen));
	if ((t.flags & ts.TypeFlags.Object) === 0 || seen.has(t)) return false;
	seen.add(t);
	const symbol = t.getSymbol();
	const name = symbol?.getName() ?? '';
	const outside = isOutsideSymbol(a, symbol);
	if (name === 'Date' && outside) return true;
	if (checker.isArrayType(t) || checker.isTupleType(t)) return typeArgs(checker, t).some((m) => containsPrimitive(a, m, seen));
	const properties = (): boolean =>
		checker.getPropertiesOfType(t).some((prop) => containsPrimitive(a, checker.getTypeOfSymbol(prop), seen));
	// 유한 매핑 타입(Record<'a' | 'b', number>)과 추론한 객체 리터럴은 선언이 lib 에 있어도 속성으로 내려간다
	if (isStructuralObject(t)) return checker.getIndexInfosOfType(t).length > 0 || properties();
	// lib 과 패키지의 제네릭(Map, Set, Iterable, Promise, …): 멤버로 들어가지 않고 타입 인자만 본다
	if (outside) {
		if (typeArgs(checker, t).some((m) => containsPrimitive(a, m, seen))) return true;
		return checker.getIndexInfosOfType(t).length > 0;
	}
	// Record 와 인덱스 시그니처: 열쇠가 원시 타입이다
	if (checker.getIndexInfosOfType(t).length > 0) return true;
	// 리포의 클래스 인스턴스(값 클래스, 경우마다 하나인 클래스)는 제 선언에서 보므로 들어가지 않는다
	if (symbol !== undefined && (symbol.flags & ts.SymbolFlags.Class) !== 0) return false;
	// 리포의 interface 는 속성으로 내려간다. 상속한 필드와 Envelope<number> 처럼 타입 인자를 채운 필드를 포함한다.
	return symbol !== undefined && (symbol.flags & ts.SymbolFlags.Interface) !== 0 && properties();
};

const noPrimitive: Rule = (files) => {
	const a = analyze(files);
	const out: Violation[] = [];
	for (const { path: p, sf } of typeFiles(a, ['model', 'decide'])) {
		const checker = a.checker();
		const bad = (node: ts.Node, message: string): void => {
			out.push({ rule: 'no-primitive', path: p, line: lineOf(sf, node), message });
		};
		const checkSignature = (decl: ts.SignatureDeclaration): void => {
			for (const param of decl.parameters) {
				// 생성자 매개변수 필드는 필드로 이미 본다
				if (ts.isConstructorDeclaration(decl) && ts.isParameterPropertyDeclaration(param, decl)) continue;
				if (containsPrimitive(a, checker.getTypeAtLocation(param))) bad(param, '원시 타입을 받는다');
			}
			if (ts.isConstructorDeclaration(decl) || ts.isSetAccessorDeclaration(decl)) return;
			const signature = checker.getSignatureFromDeclaration(decl);
			if (signature !== undefined && containsPrimitive(a, checker.getReturnTypeOfSignature(signature))) {
				bad(decl, '원시 타입을 돌려준다');
			}
		};
		// 함수 몸체 안의 지역 콜백은 시그니처가 아니므로 들어가지 않는다
		const visit = (node: ts.Node): void => {
			if (isContainer(node)) {
				for (const field of dataFields(node)) {
					if (containsPrimitive(a, fieldType(checker, field))) bad(field.node, `원시 타입 필드: ${field.name}`);
				}
			}
			if (ts.isFunctionLike(node)) {
				checkSignature(node);
				for (const param of node.parameters) if (param.type !== undefined) visit(param.type);
				if (node.type !== undefined) visit(node.type);
				return;
			}
			ts.forEachChild(node, visit);
		};
		visit(sf);
	}
	return uniq(out);
};

const valueConstruction: Rule = (files) => {
	const a = analyze(files);
	const out: Violation[] = [];
	const checker = a.checker();
	// 이름이 아니라 new 식이 만든 인스턴스의 타입으로 본다. `const W = Size; new W(…)` 같은 별칭도 잡는다.
	const isValueClass = (node: ts.NewExpression): boolean =>
		(checker.getTypeAtLocation(node).getSymbol()?.declarations ?? []).some(
			(d) => ts.isClassLike(d) && (a.pathOf(d.getSourceFile()) ?? '').endsWith('.values.ts')
		);
	// 컴포넌트의 스크립트와 템플릿 식도 본다
	for (const p of a.code) {
		if (p.endsWith('.values.ts') || p.endsWith('.wire.ts')) continue;
		const sf = a.programFile(p);
		if (sf === undefined) continue;
		const visit = (node: ts.Node): void => {
			if (ts.isNewExpression(node) && isValueClass(node)) {
				const args = node.arguments ?? [];
				if (args.some((arg) => containsPrimitive(a, checker.getTypeAtLocation(arg)))) {
					out.push({
						rule: 'value-construction',
						path: p,
						line: lineOf(sf, node),
						message: `값 클래스의 생성자에 원시 타입을 넘긴다. parser 로 만든다: ${node.expression.getText(sf)}`
					});
				}
			}
			ts.forEachChild(node, visit);
		};
		visit(sf);
	}
	return uniq(out);
};

const nominalClass: Rule = (files) => {
	const a = analyze(files);
	const out: Violation[] = [];
	const ownPrivate = (node: ts.ClassLikeDeclaration): boolean =>
		node.members.some((member) => {
			// 비공개 생성자는 정적 쪽만 바꾼다. 인스턴스 타입은 구조로 견주므로 생성자의 비공개 매개변수 필드만 센다.
			if (ts.isConstructorDeclaration(member)) {
				return member.parameters.some((param) => hasModifier(param, ts.SyntaxKind.PrivateKeyword));
			}
			if (hasModifier(member, ts.SyntaxKind.StaticKeyword)) return false;
			if (hasModifier(member, ts.SyntaxKind.PrivateKeyword)) return true;
			return member.name !== undefined && ts.isPrivateIdentifier(member.name);
		});
	for (const p of sliceCode(a)) {
		const sf = a.parsed(p);
		const role = roleOf(p);
		const visit = (node: ts.Node): void => {
			if (ts.isClassDeclaration(node) || ts.isClassExpression(node)) {
				const name = node.name?.text ?? '(이름 없음)';
				if (role !== 'values' && role !== 'model') {
					out.push({
						rule: 'nominal-class',
						path: p,
						line: lineOf(sf, node),
						message: `클래스는 .values.ts·.model.ts 에만 둔다: ${name}`
					});
				} else if (!ownPrivate(node)) {
					out.push({
						rule: 'nominal-class',
						path: p,
						line: lineOf(sf, node),
						message: `클래스가 직접 선언한 비공개 인스턴스 멤버가 없다: ${name}`
					});
				}
			}
			ts.forEachChild(node, visit);
		};
		visit(sf);
	}
	return uniq(out);
};

const noEscape: Rule = (files) => {
	const a = analyze(files);
	const out: Violation[] = [];
	for (const p of sliceCode(a)) {
		const sf = a.parsed(p);
		const bad = (line: number, message: string): void => {
			out.push({ rule: 'no-escape', path: p, line, message });
		};
		const comments = new Set<number>();
		const readComments = (ranges: ts.CommentRange[] | undefined): void => {
			for (const range of ranges ?? []) {
				if (comments.has(range.pos)) continue;
				comments.add(range.pos);
				const text = sf.text.slice(range.pos, range.end);
				const found = /@ts-(ignore|expect-error)\b/.exec(text);
				if (found !== null) bad(sf.getLineAndCharacterOfPosition(range.pos).line + 1, `${found[0]} 를 쓴다`);
			}
		};
		const visit = (node: ts.Node): void => {
			readComments(ts.getLeadingCommentRanges(sf.text, node.pos));
			readComments(ts.getTrailingCommentRanges(sf.text, node.end));
			if ((ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) && !ts.isConstTypeReference(node.type)) {
				bad(lineOf(sf, node), 'as 단언을 쓴다');
			} else if (node.kind === ts.SyntaxKind.AnyKeyword) {
				bad(lineOf(sf, node), 'any 를 쓴다');
			} else if (ts.isNonNullExpression(node)) {
				bad(lineOf(sf, node), '! 단언을 쓴다');
			} else if ((ts.isPropertyDeclaration(node) || ts.isVariableDeclaration(node)) && node.exclamationToken) {
				bad(lineOf(sf, node), '! 단언(확정 대입)을 쓴다');
			}
			ts.forEachChild(node, visit);
		};
		visit(sf);
	}
	return uniq(out);
};

// 세대의 장면 청크를 불러오는 계산한 import() 하나만 이 파일에 둔다
const DYNAMIC_LOADER = 'src/slices/stage/player.client.ts';

const unresolvedImport: Rule = (files) => {
	const a = analyze(files);
	const out: Violation[] = [];
	for (const p of a.code) {
		for (const edge of a.edges(p)) {
			if (edge.target.kind === 'unresolved') {
				out.push({
					rule: 'unresolved-import',
					path: p,
					line: edge.line,
					message: `풀리지 않는 import(${edge.target.reason}): ${edge.spec}`
				});
			}
		}
		const computed = a.computedImports(p);
		for (const line of p === DYNAMIC_LOADER ? computed.slice(1) : computed) {
			out.push({ rule: 'unresolved-import', path: p, line, message: '계산한 주소의 import()·require() 다' });
		}
	}
	return uniq(out);
};

// ---------- 포트 ----------

const PLAIN_SCALAR =
	ts.TypeFlags.String |
	ts.TypeFlags.Number |
	ts.TypeFlags.Boolean |
	ts.TypeFlags.StringLiteral |
	ts.TypeFlags.NumberLiteral |
	ts.TypeFlags.BooleanLiteral |
	ts.TypeFlags.TemplateLiteral |
	ts.TypeFlags.StringMapping |
	ts.TypeFlags.Null |
	ts.TypeFlags.Undefined |
	ts.TypeFlags.Void |
	ts.TypeFlags.Never;

/** JSON 꼴의 값, Uint8Array, 바이트 스트림, 필드가 이것들뿐인 평범한 객체(ADR-0019 「포트로 오가는 값」) */
const isPortData = (a: Analysis, t: ts.Type, seen = new Set<ts.Type>()): boolean => {
	const checker = a.checker();
	if ((t.flags & PLAIN_SCALAR) !== 0) return true;
	if (t.isUnionOrIntersection()) return t.types.every((m) => isPortData(a, m, seen));
	if ((t.flags & ts.TypeFlags.Object) === 0) return false; // any, unknown, bigint, symbol, object, 타입 매개변수
	if (seen.has(t)) return true;
	seen.add(t);
	if (t.getCallSignatures().length > 0 || t.getConstructSignatures().length > 0) return false;
	if (checker.isArrayType(t) || checker.isTupleType(t)) return typeArgs(checker, t).every((m) => isPortData(a, m, seen));
	const symbol = t.getSymbol();
	const name = symbol?.getName() ?? '';
	const outside = isOutsideSymbol(a, symbol);
	if (outside && name === 'Uint8Array') return true;
	if (outside && name === 'ReadableStream') {
		return typeArgs(checker, t).every((m) => m.getSymbol()?.getName() === 'Uint8Array');
	}
	if (symbol !== undefined && (symbol.flags & ts.SymbolFlags.Class) !== 0) return false;
	// Date, Map, Set, Promise 같은 lib 과 패키지의 이름 있는 타입은 평범한 객체가 아니다
	if (symbol !== undefined && outside && (symbol.flags & ts.SymbolFlags.Interface) !== 0) return false;
	const props = checker.getPropertiesOfType(t).every((prop) => isPortData(a, checker.getTypeOfSymbol(prop), seen));
	return props && checker.getIndexInfosOfType(t).every((info) => isPortData(a, info.type, seen));
};

const unwrapPromise = (a: Analysis, t: ts.Type): ts.Type => {
	const symbol = t.getSymbol();
	if (symbol?.getName() === 'Promise' && isOutsideSymbol(a, symbol)) return typeArgs(a.checker(), t)[0] ?? t;
	return t;
};

const portData: Rule = (files) => {
	const a = analyze(files);
	const out: Violation[] = [];
	for (const { path: p, sf } of typeFiles(a, ['ports'])) {
		const checker = a.checker();
		const checkSignature = (signature: ts.Signature, at: ts.Node, label: string): void => {
			const bad = (message: string): void => {
				out.push({ rule: 'port-data', path: p, line: lineOf(sf, at), message: `${label}: ${message}` });
			};
			for (const param of signature.getParameters()) {
				if (!isPortData(a, checker.getTypeOfSymbolAtLocation(param, at))) bad(`인자 ${param.getName()} 가 포트로 오갈 수 없는 값이다`);
			}
			if (!isPortData(a, unwrapPromise(a, checker.getReturnTypeOfSignature(signature)))) {
				bad('돌려주는 값이 포트로 오갈 수 없는 값이다');
			}
		};
		// `read?: () => …` 처럼 undefined 와 묶인 것은 벗기고, union 은 갈래마다 따로 본다.
		// 갈래들의 공통 속성만 보면 `{ read } | { save }` 의 포트를 놓친다.
		const branches = (t: ts.Type): readonly ts.Type[] => {
			const defined = checker.getNonNullableType(t);
			return defined.isUnion() ? defined.types : [defined];
		};
		// 포트 객체로 읽을 갈래: 객체와 교차 타입. 문자열·수·템플릿 리터럴, 배열, Uint8Array·Promise 같은
		// lib 의 이름 있는 타입은 값이지 포트 묶음이 아니므로 그 메서드(split, map, …)로 들어가지 않는다.
		const isPortBundle = (t: ts.Type): boolean => {
			if (t.isIntersection()) return true;
			if ((t.flags & ts.TypeFlags.Object) === 0) return false;
			if (checker.isArrayType(t) || checker.isTupleType(t)) return false;
			return !isOutsideSymbol(a, t.getSymbol());
		};
		const inRepo = (prop: ts.Symbol): boolean =>
			(prop.declarations ?? []).some((d) => a.pathOf(d.getSourceFile()) !== null);
		for (const statement of sf.statements) {
			if (!ts.isTypeAliasDeclaration(statement) && !ts.isInterfaceDeclaration(statement)) continue;
			const name = statement.name.text;
			for (const branch of branches(checker.getTypeAtLocation(statement.name))) {
				for (const signature of branch.getCallSignatures()) checkSignature(signature, statement, name);
				if (!isPortBundle(branch)) continue;
				// 리포에서 선언한 속성만 포트다. 교차 타입에 섞인 lib 의 메서드는 보지 않는다.
				for (const prop of checker.getPropertiesOfType(branch).filter(inRepo)) {
					const at = prop.declarations?.[0] ?? statement;
					for (const member of branches(checker.getTypeOfSymbolAtLocation(prop, at))) {
						for (const signature of member.getCallSignatures()) checkSignature(signature, at, `${name}.${prop.getName()}`);
					}
				}
			}
		}
	}
	return uniq(out);
};

export const RULES: Record<string, Rule> = {
	'slice-imports': sliceImports,
	'base-imports': baseImports,
	'wiring-imports': wiringImports,
	'public-face': publicFace,
	'wiring-logic': wiringLogic,
	'role-suffix': roleSuffix,
	'role-imports': roleImports,
	'scene-kit-user': sceneKitUser,
	'engine-no-svelte': engineNoSvelte,
	'no-discriminant': noDiscriminant,
	'no-primitive': noPrimitive,
	'value-construction': valueConstruction,
	'nominal-class': nominalClass,
	'no-escape': noEscape,
	'unresolved-import': unresolvedImport,
	'port-data': portData
};
