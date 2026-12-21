// 슬라이스 구조와 타입 규칙(Handbook 「구조와 불변식」, ADR-0019, ADR-0021).
// 규칙은 모두 파일 목록을 받아 위반 목록을 돌려준다. 그래프와 타입 검사기는 source-files.ts 가 만든다.
import ts from 'typescript';
import {
	analyze,
	ENGINE_SLICES,
	isHubUi,
	isNamePosition,
	isPlatform,
	isPlayerSide,
	isSceneKit,
	isServerOnly,
	isShellFile,
	isSliceFace,
	packageNeeds,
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

/**
 * 간선 하나에서 출발해 닿는 hit 파일마다 거기까지의 경로를 하나씩 모은다.
 * hit 인 파일과 pass 가 거짓인 파일에서는 더 따라가지 않는다.
 * trace 는 가장 가까운 하나만 돌려주므로, 허락한 대상 옆에 함께 닿는 다른 대상을 봐야 하는 규칙은 이것을 쓴다.
 */
const traceAll = (
	a: Analysis,
	edge: Edge,
	hit: (p: string) => boolean,
	pass: (p: string) => boolean
): string[][] => {
	if (edge.target.kind !== 'repo') return [];
	const found: string[][] = [];
	const queue: string[][] = [[edge.target.path]];
	const seen = new Set<string>([edge.from]);
	while (queue.length > 0) {
		const chain = queue.shift() ?? [];
		const current = chain[chain.length - 1] ?? '';
		if (seen.has(current)) continue;
		seen.add(current);
		if (hit(current)) {
			found.push(chain);
			continue;
		}
		if (!pass(current)) continue;
		for (const next of a.edges(current)) {
			if (next.target.kind === 'repo' && !seen.has(next.target.path)) queue.push([...chain, next.target.path]);
		}
	}
	return found;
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

// 플레이어 문서가 실을 수 있는 hub-ui 파일은 허브 토큰 변수 하나다(ADR-0017 규칙 3)
const HUB_UI_TOKENS = 'src/hub-ui/styles/tokens.css';

/** hub-ui 를 import해도 되는 파일: 엔진이 아닌 슬라이스의 화면 파일과 라우트의 .svelte(ADR-0017 규칙 2) */
const mayImportHubUi = (a: Analysis, q: string): boolean => {
	if (a.inRoutes(q) && q.endsWith('.svelte')) return true;
	const own = sliceOf(q);
	const role = roleOf(q);
	return own !== null && !ENGINE_SLICES.includes(own) && (role === 'svelte' || role === 'svelte-ts');
};

/** hub-ui 가 import한 리포 파일의 자리 이름. hub-ui 안이면 null */
const outsideHubUi = (a: Analysis, t: string): string | null => {
	if (isHubUi(t)) return null;
	if (sliceOf(t) !== null) return '슬라이스';
	if (isPlatform(t)) return 'platform';
	if (isSceneKit(t)) return 'scene-kit';
	if (a.isWiring(t)) return '배선';
	return 'hub-ui 밖의 리포 파일';
};

/**
 * 기반의 import 경계. platform·scene-kit·hub-ui 는 슬라이스를 import하지 않고, platform 은 배선을 import하지 않는다.
 * hub-ui 는 hub-ui 밖의 리포 파일과 `$app/*`·`$env/*` 를 import하지 않는다(ADR-0017 규칙 1).
 * hub-ui 를 import하는 쪽도 여기서 본다(규칙 2·3). 라우트의 .svelte 는 무엇이든, 플레이어 문서에 실리는 쪽은
 * styles/tokens.css 만 되고, 그 밖의 파일(배선의 .ts, hooks, platform, 굽기 셸 등)은 import하지 못한다.
 * 슬라이스 파일이 hub-ui 를 import하는 것은 역할에 따라 role-imports 가 본다.
 */
const baseImports: Rule = (files) => {
	const a = analyze(files);
	const out: Violation[] = [];
	const bad = (p: string, edge: Edge, message: string): void => {
		out.push({ rule: 'base-imports', path: p, line: edge.line, message: `${message}: ${edge.spec}` });
	};
	for (const p of a.code.filter((q) => sliceOf(q) === null)) {
		for (const edge of a.edges(p)) {
			const t = edge.target;
			if (isHubUi(p)) {
				// 풀리지 않은 SvelteKit 이름도 적힌 이름으로 거절한다. 풀리지 않는 것은 unresolved-import 가 따로 본다
				if (edge.spec.startsWith('$app/') || edge.spec.startsWith('$env/')) {
					bad(p, edge, 'hub-ui 가 SvelteKit 의 $app·$env 를 import한다');
				} else if (t.kind === 'repo') {
					const where = outsideHubUi(a, t.path);
					if (where !== null) bad(p, edge, `hub-ui 는 hub-ui 밖을 import하지 않는다(${where}, ${t.path})`);
				}
				continue;
			}
			if (t.kind !== 'repo') continue;
			if (isPlatform(p) || isSceneKit(p)) {
				if (sliceOf(t.path) !== null) bad(p, edge, `기반이 슬라이스를 import한다(${t.path})`);
				else if (isPlatform(p) && a.isWiring(t.path)) bad(p, edge, `platform 이 배선을 import한다(${t.path})`);
			}
			if (isPlayerSide(p)) {
				// 플레이어 쪽은 다른 파일을 거쳐 닿는 hub-ui 도 문서에 싣는다. 다른 플레이어 쪽 파일은 제 간선을 스스로 보므로
				// 지나가지 않는다. 길의 마지막 마디가 hub-ui 를 import하면 안 되는 파일이면 그 자리가 이미 걸리므로 여기서는 넘긴다
				for (const chain of traceAll(a, edge, isHubUi, (q) => !isPlayerSide(q))) {
					const target = chain[chain.length - 1] ?? '';
					if (target === HUB_UI_TOKENS) continue;
					if (chain.length === 1) {
						bad(p, edge, `플레이어 문서에 실리는 파일은 hub-ui 의 styles/tokens.css 만 싣는다(${target})`);
					} else if (mayImportHubUi(a, chain[chain.length - 2] ?? '')) {
						bad(p, edge, `플레이어 문서에 실리는 파일이 다른 파일을 거쳐 hub-ui 를 싣는다(${via(p, chain)})`);
					}
				}
				continue;
			}
			if (!isHubUi(t.path)) continue;
			if (a.inRoutes(p) && p.endsWith('.svelte')) continue;
			bad(p, edge, `hub-ui 는 엔진이 아닌 슬라이스의 화면 파일과 라우트의 .svelte 만 import한다(${t.path})`);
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
	[ts.SyntaxKind.ClassExpression, '클래스 식']
];

// 단락 평가도 분기다. 오른쪽을 셀지 왼쪽 값으로 가른다. 복합 대입(&&=, ||=, ??=)도 같다.
const SHORT_CIRCUIT: [ts.SyntaxKind, string][] = [
	[ts.SyntaxKind.AmpersandAmpersandToken, '&&'],
	[ts.SyntaxKind.BarBarToken, '||'],
	[ts.SyntaxKind.QuestionQuestionToken, '??'],
	[ts.SyntaxKind.AmpersandAmpersandEqualsToken, '&&='],
	[ts.SyntaxKind.BarBarEqualsToken, '||='],
	[ts.SyntaxKind.QuestionQuestionEqualsToken, '??=']
];

const wiringLogic: Rule = (files) => {
	const a = analyze(files);
	const out: Violation[] = [];
	const kinds = new Map(LOGIC);
	const operators = new Map(SHORT_CIRCUIT);
	for (const p of a.code.filter((q) => a.isWiring(q))) {
		const sf = a.parsed(p);
		const visit = (node: ts.Node): void => {
			const what = ts.isBinaryExpression(node) ? operators.get(node.operatorToken.kind) : kinds.get(node.kind);
			if (what !== undefined) {
				out.push({ rule: 'wiring-logic', path: p, line: lineOf(sf, node), message: `배선에 로직이 있다: ${what}` });
			}
			ts.forEachChild(node, visit);
		};
		visit(sf);
		// 템플릿의 블록: {#if}, {#each}, {#await}, {#key}(값이 바뀌면 다시 그린다), {#snippet}(배선 안에 조각 정의).
		// 템플릿 식(삼항, 단락 평가, 처리기 안의 if)은 위의 TypeScript 읽기가 본다.
		const blocks = new Map([
			['IfBlock', '{#if}'],
			['EachBlock', '{#each}'],
			['AwaitBlock', '{#await}'],
			['KeyBlock', '{#key}'],
			['SnippetBlock', '{#snippet}']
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

// scene-kit 의 공개 진입점. 전체 면(장면이 쓰는 면)과 Svelte 없는 면이다.
const SCENE_KIT_ENTRY = 'src/scene-kit/index.ts';
const SCENE_KIT_CORE = 'src/scene-kit/core.ts';

/**
 * scene-kit 에 닿는 슬라이스는 stage 뿐이고, stage 와 배선이 닿는 scene-kit 파일은 두 공개 진입점뿐이다.
 * 적힌 이름(패키지 이름, 하위 경로, 상대 경로)이 아니라 풀린 파일로 본다. 타입 전용 import, 다시 내보내기,
 * import() 도 같은 간선이다. 슬라이스도 배선도 아닌 파일(platform, hub-ui)을 거쳐 닿는 길도 따라가고,
 * 길이 처음 닿는 scene-kit 파일을 대상으로 본다.
 */
const sceneKitUser: Rule = (files) => {
	const a = analyze(files);
	const out: Violation[] = [];
	const relay = (q: string): boolean => sliceOf(q) === null && !a.isWiring(q);
	const isEntry = (q: string): boolean => q === SCENE_KIT_ENTRY || q === SCENE_KIT_CORE;
	for (const p of a.code.filter((q) => sliceOf(q) !== null || a.isWiring(q))) {
		const own = sliceOf(p);
		for (const edge of a.edges(p)) {
			for (const chain of traceAll(a, edge, isSceneKit, relay)) {
				const target = chain[chain.length - 1] ?? '';
				if (own !== null && own !== 'stage') {
					out.push({
						rule: 'scene-kit-user',
						path: p,
						line: edge.line,
						message: `scene-kit 에 닿는 슬라이스는 stage 뿐이다: ${via(p, chain)}`
					});
				} else if (!isEntry(target)) {
					const who = own === null ? '배선은' : 'stage 는';
					out.push({
						rule: 'scene-kit-user',
						path: p,
						line: edge.line,
						message: `${who} scene-kit 의 공개 진입점(index.ts, core.ts)만 import한다: ${via(p, chain)}`
					});
				}
			}
		}
	}
	return uniq(out);
};

// Svelte 컴파일러가 읽는 파일. import 문이 없어도 컴파일한 결과가 Svelte 런타임을 부른다.
const SVELTE_FILE = /\.svelte(\.[jt]s)?$/;

/** 이 간선이 리포 밖에서 Svelte 런타임을 끌어오면 그 이름, 아니면 null. */
const svelteOutside = (edge: Edge): string | null => {
	const t = edge.target;
	if (t.kind === 'package') {
		if (t.name === 'svelte') return edge.spec;
		// 설치된 패키지가 제 package.json 에 svelte 를 의존성으로 적었다(@sveltejs/kit 같은 것)
		return packageNeeds(t.name, 'svelte') ? `${edge.spec}(svelte 에 기대는 패키지)` : null;
	}
	// SvelteKit 이 내주는 $app/* 는 Svelte 런타임 위에서 돈다. $env/* 와 ./$types 는 값이나 타입뿐이다
	if (t.kind === 'kit' && t.name.startsWith('$app/')) return `${edge.spec}(SvelteKit 런타임)`;
	return null;
};

/**
 * 간선 하나에서 svelte 로 가는 길. 없으면 null.
 * 길의 끝은 패키지 svelte(하위 경로 포함), svelte 에 기대는 패키지, $app/*, 또는 리포의 .svelte·.svelte.ts·.svelte.js 파일이다.
 * skip 인 파일은 지나가지 않는다(엔진 슬라이스의 파일은 그 파일의 간선에서 따로 본다).
 */
const svelteChain = (a: Analysis, edge: Edge, skip: (p: string) => boolean): string[] | null => {
	const outside = svelteOutside(edge);
	if (outside !== null) return [outside];
	if (edge.target.kind !== 'repo') return null;
	const queue: string[][] = [[edge.target.path]];
	const seen = new Set<string>([edge.from]);
	while (queue.length > 0) {
		const chain = queue.shift() ?? [];
		const current = chain[chain.length - 1] ?? '';
		if (seen.has(current)) continue;
		seen.add(current);
		if (skip(current)) continue;
		if (SVELTE_FILE.test(current)) return chain;
		for (const next of a.edges(current)) {
			const name = svelteOutside(next);
			if (name !== null) return [...chain, name];
			if (next.target.kind === 'repo' && !seen.has(next.target.path)) queue.push([...chain, next.target.path]);
		}
	}
	return null;
};

/**
 * 엔진 슬라이스와 scene-kit 의 core 면에서 svelte 로 가는 import 경로가 없다.
 * 바로 적은 import만이 아니라 그래프를 끝까지 따라간다. 전체 면(`@presentation-hub/scene-kit`)은 Svelte 어댑터를
 * 다시 내보내므로, 엔진이 전체 면에서 이름 하나만 가져와도 길이 생긴다.
 * 타입 전용 import도 간선으로 센다. `import { type X }` 는 verbatimModuleSyntax 에서 부수 효과 import로 남고,
 * 값과 타입을 가르지 않아야 타입 한 줄을 값으로 바꾸는 수정이 이 규칙을 조용히 지나가지 못한다.
 * 풀리지 않는 간선과 계산한 주소의 import() 는 unresolved-import 가 실패로 둔다.
 */
const engineNoSvelte: Rule = (files) => {
	const a = analyze(files);
	const out: Violation[] = [];
	const engine = (p: string): boolean => ENGINE_SLICES.includes(sliceOf(p) ?? '');
	for (const file of files.filter((f) => engine(f.path))) {
		if (SVELTE_FILE.test(file.path)) {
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
			const chain = svelteChain(a, edge, engine);
			if (chain !== null) {
				out.push({
					rule: 'engine-no-svelte',
					path: p,
					line: edge.line,
					message: `엔진 슬라이스에서 svelte 로 가는 import 경로가 있다: ${via(p, chain)}`
				});
			}
		}
	}
	// core 면은 엔진이 쓰든 안 쓰든 Svelte 가 없어야 한다. 배선도 이 면으로 scene-kit 의 값을 읽는다
	for (const edge of a.code.includes(SCENE_KIT_CORE) ? a.edges(SCENE_KIT_CORE) : []) {
		const chain = svelteChain(a, edge, () => false);
		if (chain !== null) {
			out.push({
				rule: 'engine-no-svelte',
				path: SCENE_KIT_CORE,
				line: edge.line,
				message: `scene-kit 의 core 면에서 svelte 로 가는 import 경로가 있다: ${via(SCENE_KIT_CORE, chain)}`
			});
		}
	}
	return uniq(out);
};

// ---------- 타입 모델링 ----------

/** 검사 대상은 반드시 타입 프로그램에 있어야 한다. 가상 파일 누락도 시험 실패다. */
const typeFiles = (a: Analysis, roles: Role[]): { path: string; sf: ts.SourceFile }[] =>
	sliceCode(a)
		.filter((p) => {
			const role = roleOf(p);
			return !p.endsWith('.svelte') && role !== null && roles.includes(role);
		})
		.map((p) => {
			const sf = a.programFile(p);
			if (!sf) throw new Error(`타입 프로그램에 없는 코드 파일이다: ${p}`);
			return { path: p, sf };
		});

const hasModifier = (node: ts.Node, kind: ts.SyntaxKind): boolean =>
	ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((m) => m.kind === kind);

type Field = { node: ts.Node; name: string };

/** 실제로 보관하는 값만 센다. 타입 구분을 위해 declare로 둔 비공개 표식은 빼고 본다. */
const isInstanceField = (node: ts.Declaration): boolean => {
	if (ts.isParameter(node)) return ts.isConstructorDeclaration(node.parent) && ts.isParameterPropertyDeclaration(node, node.parent);
	if (!ts.isPropertyDeclaration(node) || hasModifier(node, ts.SyntaxKind.StaticKeyword)) return false;
	return !(hasModifier(node, ts.SyntaxKind.DeclareKeyword) && hasModifier(node, ts.SyntaxKind.PrivateKeyword) &&
		node.initializer === undefined);
};

/** 데이터 필드. 값 없이 declare 로만 선언한 비공개 표식은 빼고, 생성자 매개변수 필드는 넣는다. */
const dataFields = (container: ts.Node, checker: ts.TypeChecker): Field[] => {
	/** 계산된 이름(`['kind']`, 상수 `[KEY]`)은 타입 검사기가 푼 문자열로 읽는다. */
	const nameOf = (name: ts.PropertyName | ts.BindingName): string => {
		if (ts.isIdentifier(name) || ts.isPrivateIdentifier(name) || ts.isStringLiteral(name)) return name.text.replace(/^#/, '');
		if (ts.isComputedPropertyName(name)) {
			const type = checker.getTypeAtLocation(name.expression);
			if (type.isStringLiteral()) return type.value;
		}
		return '';
	};
	if (ts.isClassLike(container)) {
		const fields: Field[] = [];
		for (const member of container.members) {
			if (ts.isPropertyDeclaration(member) && isInstanceField(member)) {
				fields.push({ node: member, name: nameOf(member.name) });
			}
			if (ts.isConstructorDeclaration(member)) {
				for (const param of member.parameters) {
					if (isInstanceField(param)) fields.push({ node: param, name: nameOf(param.name) });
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

/** 클래스의 인스턴스 타입. 선언은 그 자리의 타입이 인스턴스 타입이고, 식은 생성자 타입이라 만든 것의 타입을 읽는다. */
const instanceTypeOf = (checker: ts.TypeChecker, node: ts.ClassLikeDeclaration): ts.Type | undefined =>
	ts.isClassDeclaration(node)
		? checker.getTypeAtLocation(node)
		: checker.getTypeAtLocation(node).getConstructSignatures()[0]?.getReturnType();

const extendsOf = (node: ts.ClassLikeDeclaration): ts.ExpressionWithTypeArguments[] =>
	(node.heritageClauses ?? [])
		.filter((clause) => clause.token === ts.SyntaxKind.ExtendsKeyword)
		.flatMap((clause) => clause.types);

/**
 * 기반을 끝까지 소스의 클래스 선언으로 따라갈 수 있는가. 인터페이스, 매핑한 타입, 타입 리터럴, 라이브러리 선언은
 * 무엇을 보관하는지 선언만으로 알 수 없다. 클래스에 합친 네임스페이스는 인스턴스에 필드를 더하지 않고,
 * 합친 인터페이스는 다른 것을 물려받지 않으면 제 속성이 소스에 다 보이므로 따라간 것으로 본다.
 */
const tracesToClasses = (checker: ts.TypeChecker, node: ts.ClassLikeDeclaration, seen = new Set<ts.Node>()): boolean => {
	if (seen.has(node)) return true;
	seen.add(node);
	return extendsOf(node).every((base) => {
		const declarations = checker.getTypeAtLocation(base).getSymbol()?.declarations ?? [];
		return declarations.some((declaration) => ts.isClassLike(declaration)) && declarations.every((declaration) => {
			if (declaration.getSourceFile().isDeclarationFile) return false;
			if (ts.isClassLike(declaration)) return tracesToClasses(checker, declaration, seen);
			if (ts.isModuleDeclaration(declaration)) return true;
			return ts.isInterfaceDeclaration(declaration) && (declaration.heritageClauses ?? []).length === 0;
		});
	});
};

type InheritedField = { name: string; type: ts.Type };

/**
 * 인스턴스가 기반에서 물려받아 보관하는 필드 가운데 소스의 선언으로 확인되는 것. 타입은 이 클래스가 대입한
 * 타입 인자를 반영한다. 이 클래스가 같은 키를 다시 선언한 필드는 제 필드이므로 넣지 않는다.
 * 라이브러리 선언의 속성은 접근자인지 보관하는 값인지 알 수 없어 넣지 않는다. 이 목록이 전부인지는
 * tracesToClasses 가 따로 답한다.
 */
const inheritedFields = (checker: ts.TypeChecker, node: ts.ClassLikeDeclaration): InheritedField[] => {
	if (extendsOf(node).length === 0) return [];
	const type = instanceTypeOf(checker, node);
	if (type === undefined) return [];
	const own = (declaration: ts.Declaration): boolean =>
		(ts.isParameter(declaration) ? declaration.parent.parent : declaration.parent) === node;
	const stored = (declaration: ts.Declaration): boolean =>
		!declaration.getSourceFile().isDeclarationFile && (isInstanceField(declaration) || ts.isPropertySignature(declaration));
	/** 비공개 이름(#kind)은 제 필드처럼 # 을 떼고 본다. 따옴표로 적은 공개 이름은 그대로 둔다. */
	const nameOf = (prop: ts.Symbol): string => {
		const name = prop.valueDeclaration && ts.getNameOfDeclaration(prop.valueDeclaration);
		return name !== undefined && ts.isPrivateIdentifier(name) ? name.text.replace(/^#/, '') : prop.getName();
	};
	const fields: InheritedField[] = [];
	for (const prop of checker.getPropertiesOfType(type)) {
		const declarations = prop.declarations ?? [];
		if (declarations.some(own) || !declarations.some(stored)) continue;
		fields.push({ name: nameOf(prop), type: checker.getTypeOfSymbol(prop) });
	}
	return fields;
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

// ---------- 타입을 따라 내려가는 길 ----------

/** 길이 이보다 길면 판정하지 못한 것이다. 통과로 두지 않고 위반으로 알린다. */
const MAX_TYPE_DEPTH = 100;
const TOO_DEEP = `타입이 ${MAX_TYPE_DEPTH}단계 넘게 이어져 판정하지 못했다`;

/** 검사 중단 사유만 규칙 위반으로 바꾼다. 검사 코드 자체의 예외는 그대로 전파한다. */
class InspectionFailure extends Error {}

/** 원래 선언 밖에서 물려받은 속성은 그 속성을 쓰는 선언의 줄로 보고한다. */
type Site = { node: ts.Node; label: string };

/** 규칙은 끝값과 컨테이너의 구분, 필드에 적용할 조건만 정한다. */
type Inspector = {
	step: (type: ts.Type, site: Site) => 'leaf' | 'arguments' | 'members' | 'fields' | 'constraint';
	field?: (prop: ts.Symbol, value: ts.Type, site: Site) => void;
	signature?: (signature: ts.Signature, site: Site) => void;
};

/** 타입 검사기가 같은 선언에 같은 인자를 적용한 경우만 순환이다. 인자가 늘어나는 전개는 계속 본다. */
const sameInstantiation = (checker: ts.TypeChecker, a: ts.Type, b: ts.Type): boolean => {
	if (a === b) return true;
	/** 이름이나 출력 길이가 같아도 인자의 타입이 하나라도 다르면 계속 검사한다. */
	const sameArgs = (x: readonly ts.Type[], y: readonly ts.Type[]) =>
		x.length === y.length && x.every((arg, i) => arg === y[i]);
	if (a.aliasSymbol && a.aliasSymbol === b.aliasSymbol && a.aliasTypeArguments && b.aliasTypeArguments) {
		return sameArgs(a.aliasTypeArguments, b.aliasTypeArguments);
	}
	return isTypeReference(a) && isTypeReference(b) && a.target === b.target &&
		sameArgs(checker.getTypeArguments(a), checker.getTypeArguments(b));
};

/**
 * 합집합·교집합의 각 갈래와 배열·튜플의 원소, 구체화한 필드와 인덱스 값을 따라간다.
 * 현재 경로의 같은 타입만 순환으로 닫는다. 검사를 끝낸 타입은 같은 보고 위치에서만 재사용한다.
 * 검사하지 못한 타입이나 깊이 초과는 이유를 돌려주고, 끝까지 확인했을 때만 undefined를 돌려준다.
 */
const inspectType = (
	checker: ts.TypeChecker,
	root: ts.Type | undefined,
	start: Site,
	inspector: Inspector
): string | undefined => {
	if (!root) return '선언의 이름을 풀 수 없어 타입을 판정하지 못했다';
	const active: ts.Type[] = [];
	const done = new Map<ts.Node, Set<ts.Type>>();
	/** 속성 이름의 원래 선언은 보고 위치에만 쓴다. 타입은 항상 현재 인스턴스에서 읽는다. */
	const members = (type: ts.Type, site: Site, fieldsOnly: boolean): void => {
		// 상속·매핑한 메서드도 인자를 대입한 뒤의 시그니처를 본다. 포트는 이 자리에서 데이터 규칙으로 바꾼다.
		for (const signature of [...type.getCallSignatures(), ...type.getConstructSignatures()]) {
			if (inspector.signature) inspector.signature(signature, site);
			else {
				for (const param of signature.getParameters()) visit(checker.getTypeOfSymbol(param), site);
				visit(signature.getReturnType(), site);
			}
		}
		const all = checker.getPropertiesOfType(type);
		const props = fieldsOnly ? all.filter((prop) => prop.declarations?.some((d) =>
			isInstanceField(d) && !d.getSourceFile().fileName.endsWith('.values.ts'))) : all;
		for (const prop of props) {
			const value = checker.getTypeOfSymbol(prop);
			const own = prop.declarations?.find((d) => d.getSourceFile() === start.node.getSourceFile() &&
				d.pos >= start.node.pos && d.end <= start.node.end);
			const child = { node: own ?? site.node, label: `${site.label}.${prop.getName()}` };
			inspector.field?.(prop, value, child);
			visit(value, child);
		}
		for (const info of checker.getIndexInfosOfType(type)) {
			visit(info.type, { node: site.node, label: `${site.label}[${checker.typeToString(info.keyType)}]` });
		}
	};
	/** 경로가 끝나기 전의 순환과 끝난 하위 트리의 재사용을 분리한다. */
	const visit = (type: ts.Type, site: Site): void => {
		if (done.get(site.node)?.has(type) || active.some((t) => sameInstantiation(checker, t, type))) return;
		if (active.length >= MAX_TYPE_DEPTH) throw new InspectionFailure(TOO_DEEP);
		if (type.flags & ts.TypeFlags.Any) throw new InspectionFailure('타입을 풀 수 없거나 any여서 판정하지 못했다');
		active.push(type);
		if (type.isUnionOrIntersection()) {
			for (const part of type.types) visit(part, site);
		} else if (checker.isArrayType(type) || checker.isTupleType(type)) {
			for (const item of typeArgs(checker, type)) visit(item, { node: site.node, label: site.label + '[]' });
		} else {
			const step = inspector.step(type, site);
			if (step === 'arguments') {
				for (const arg of typeArgs(checker, type)) visit(arg, site);
			} else if (step === 'constraint') {
				const constraint = type.getConstraint();
				if (constraint) visit(constraint, site);
			} else if (step === 'members' || step === 'fields') {
				if (!isObjectType(type)) throw new InspectionFailure(`타입을 판정하지 못했다: ${checker.typeToString(type)}`);
				members(type, site, step === 'fields');
			}
		}
		active.pop();
		const checked = done.get(site.node) ?? new Set<ts.Type>();
		checked.add(type);
		done.set(site.node, checked);
	};
	try {
		visit(root, start);
	} catch (error) {
		if (error instanceof InspectionFailure) return error.message;
		throw error;
	}
};

/** 검사기는 풀리지 않은 상속 대상을 멤버 목록에서 빼므로 먼저 그 자리의 오류 타입을 확인한다. */
const declaredType = (
	checker: ts.TypeChecker,
	node: ts.InterfaceDeclaration | ts.TypeAliasDeclaration
): ts.Type | undefined => {
	if (ts.isInterfaceDeclaration(node)) {
		for (const clause of node.heritageClauses ?? []) {
			for (const parent of clause.types) {
				const base = checker.getTypeAtLocation(parent);
				if (base.flags & ts.TypeFlags.Any) return base;
			}
		}
	}
	const symbol = checker.getSymbolAtLocation(node.name);
	return symbol && checker.getDeclaredTypeOfSymbol(symbol);
};

const isObjectType = (t: ts.Type): t is ts.ObjectType => (t.flags & ts.TypeFlags.Object) !== 0;

/** 값 클래스는 제 선언에서만 본다. 제네릭 경우 클래스는 인자를 대입한 필드도 본다. */
const domainStep = (a: Analysis, t: ts.Type): ReturnType<Inspector['step']> => {
	if (t.flags & ts.TypeFlags.TypeParameter) return 'constraint';
	if (t.flags & (PRIMITIVE | ts.TypeFlags.Null | ts.TypeFlags.Undefined | ts.TypeFlags.Void |
		ts.TypeFlags.Never | ts.TypeFlags.ESSymbolLike)) return 'leaf';
	const symbol = t.getSymbol();
	if (symbol && (symbol.flags & ts.SymbolFlags.Class)) {
		if (!isTypeReference(t) || !t.target.typeParameters?.length || isOutsideSymbol(a, symbol)) return 'leaf';
		return symbol.declarations?.some((d) => d.getSourceFile().fileName.endsWith('.values.ts')) ? 'leaf' : 'fields';
	}
	if (symbol && (symbol.flags & ts.SymbolFlags.Interface) && isOutsideSymbol(a, symbol)) return 'arguments';
	return 'members';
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

/** 선언과 추론한 시그니처 모두에서 중첩·상속·매핑한 판별 필드를 찾는다. */
const noDiscriminant: Rule = (files) => {
	const a = analyze(files);
	const out: Violation[] = [];
	for (const { path: p, sf } of typeFiles(a, ['values', 'model', 'decide'])) {
		const checker = a.checker();
		const values = roleOf(p) === 'values';
		const bad = (node: ts.Node, message: string): void => {
			out.push({ rule: 'no-discriminant', path: p, line: lineOf(sf, node), message });
		};
		/** 값 클래스가 boolean 하나나 문자열 union 하나만 감싼 것은 값의 범위다. */
		const field = (at: ts.Node, name: string, type: ts.Type, singleValue = false): void => {
			if (DISCRIMINANTS.includes(name)) bad(at, `판별 필드가 있다: ${name}`);
			else if (!singleValue) {
				const resolved = checker.getBaseConstraintOfType(type) ?? type;
				if (isStringLiteralUnion(resolved)) bad(at, `문자열 리터럴 union 필드가 있다: ${name}`);
				else if (isBooleanType(resolved)) bad(at, `boolean 필드가 있다: ${name}`);
			}
		};
		/** unknown에는 읽을 수 있는 필드가 없다. 풀리지 않은 이름의 오류 타입(any)은 순회가 거절한다. */
		const check = (node: ts.Node, type: ts.Type | undefined): void => {
			const failure = inspectType(checker, type, { node, label: '' }, {
				step: (t) => t.flags & ts.TypeFlags.Unknown ? 'leaf' : domainStep(a, t),
				field: (prop, value, site) => field(site.node, prop.getName(), value)
			});
			if (failure) bad(node, failure);
		};
		for (const { node, type } of signatureTypes(checker, sf)) check(node, type);
		/** 클래스의 비공개 필드와 생성자 매개변수 필드는 AST에서 직접 읽는다. */
		const visit = (node: ts.Node): void => {
			if (ts.isEnumDeclaration(node)) bad(node, `enum 을 쓴다: ${node.name.text}`);
			if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) check(node, declaredType(checker, node));
			if (ts.isHeritageClause(node) && ts.isClassLike(node.parent)) {
				for (const base of node.types) check(base, checker.getTypeAtLocation(base));
			}
			if (ts.isTypeParameterDeclaration(node) && node.constraint && !ts.isMappedTypeNode(node.parent)) {
				check(node, checker.getTypeAtLocation(node.constraint));
			}
			if (isContainer(node)) {
				const fields = dataFields(node, checker);
				// 값 클래스가 물려받은 필드까지 세어 하나뿐일 때만 값의 범위로 본다. 기반을 소스의 클래스 선언까지
				// 따라갈 수 없으면 센 것이 전부인지 알 수 없어 예외를 주지 않는다
				const valueClass = values && ts.isClassLike(node) ? node : undefined;
				const inherited = valueClass === undefined ? [] : inheritedFields(checker, valueClass);
				const singleValue = valueClass !== undefined && tracesToClasses(checker, valueClass) &&
					fields.length + inherited.length === 1;
				for (const f of fields) field(f.node, f.name, fieldType(checker, f), singleValue);
				// 기반 클래스에서는 하나뿐이라 허용된 필드도, 이 클래스에서 여럿 가운데 하나이면 다시 본다
				if (valueClass !== undefined && !singleValue) {
					for (const f of inherited) field(valueClass.name ?? valueClass, f.name, f.type);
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

/** 원시 타입, Date, 원시 열쇠로 색인하는 객체와 그 컨테이너를 거절한다. */
const primitiveFailure = (a: Analysis, root: ts.Type | undefined, node: ts.Node, message: string): string | undefined => {
	const checker = a.checker();
	return inspectType(checker, root, { node, label: '' }, {
		step: (t) => {
			const symbol = t.getSymbol();
			if ((t.flags & PRIMITIVE) || (symbol?.getName() === 'Date' && isOutsideSymbol(a, symbol)) ||
				(isObjectType(t) && checker.getIndexInfosOfType(t).length > 0)) throw new InspectionFailure(message);
			return domainStep(a, t);
		}
	});
};

/** 모델과 결정 함수의 필드·시그니처 및 내보내기만 한 타입에도 같은 판정을 적용한다. */
const noPrimitive: Rule = (files) => {
	const a = analyze(files);
	const out: Violation[] = [];
	for (const { path: p, sf } of typeFiles(a, ['model', 'decide'])) {
		const checker = a.checker();
		const bad = (node: ts.Node, message: string): void => {
			out.push({ rule: 'no-primitive', path: p, line: lineOf(sf, node), message });
		};
		/** 원시값을 찾았거나 검사를 마치지 못했을 때 이유를 남긴다. */
		const check = (node: ts.Node, type: ts.Type | undefined, message: string): void => {
			const failure = primitiveFailure(a, type, node, message);
			if (failure) bad(node, failure);
		};
		/** 생성자 매개변수 필드는 따로 검사한다. 나머지 인자와 반환은 추론한 타입까지 검사한다. */
		const checkSignature = (decl: ts.SignatureDeclaration): void => {
			for (const param of decl.parameters) {
				// 생성자 매개변수 필드는 필드로 이미 본다
				if (ts.isConstructorDeclaration(decl) && ts.isParameterPropertyDeclaration(param, decl)) continue;
				check(param, checker.getTypeAtLocation(param), '원시 타입을 받는다');
			}
			if (ts.isConstructorDeclaration(decl) || ts.isSetAccessorDeclaration(decl)) return;
			const signature = checker.getSignatureFromDeclaration(decl);
			check(decl, signature?.getReturnType(), '원시 타입을 돌려준다');
		};
		/** 함수 몸체의 지역 콜백은 빼고, 선언 및 시그니처에 든 타입을 읽는다. */
		const visit = (node: ts.Node): void => {
			if (isContainer(node)) {
				for (const field of dataFields(node, checker)) check(field.node, fieldType(checker, field), `원시 타입 필드: ${field.name}`);
			}
			if (ts.isHeritageClause(node) && ts.isClassLike(node.parent)) {
				for (const base of node.types) check(base, checker.getTypeAtLocation(base), '원시 타입 필드를 물려받는다');
			}
			if (ts.isTypeParameterDeclaration(node) && node.constraint && !ts.isMappedTypeNode(node.parent)) {
				check(node, checker.getTypeAtLocation(node.constraint), `원시 타입 제약: ${node.name.text}`);
			}
			if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) {
				const what = ts.isInterfaceDeclaration(node) ? 'interface' : '타입 별칭';
				check(node.name, declaredType(checker, node), `원시 타입을 담은 ${what}: ${node.name.text}`);
			}
			if (ts.isFunctionLike(node)) {
				checkSignature(node);
				for (const param of node.typeParameters ?? []) visit(param);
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

/** 값 클래스에 직접 넘기는 인자도 모델 시그니처와 같은 깊이까지 판정한다. */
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
		/** 생성자 이름을 바꿔 불러도 인스턴스 타입으로 값 클래스를 찾는다. */
		const visit = (node: ts.Node): void => {
			if (ts.isNewExpression(node) && isValueClass(node)) {
				const callee = node.expression.getText(sf);
				for (const arg of node.arguments ?? []) {
					const failure = primitiveFailure(a, checker.getTypeAtLocation(arg), arg,
						`값 클래스의 생성자에 원시 타입을 넘긴다. parser 로 만든다: ${callee}`);
					if (failure) out.push({ rule: 'value-construction', path: p, line: lineOf(sf, node), message: failure });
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

// CommonJS 로만 읽히는 파일. Node 는 그 안의 require() 를 require 조건으로 풀어 import 와 다른 대상을 부를 수 있다
const COMMONJS_FILE = /\.(cjs|cts)$/;

/**
 * 그래프가 실행 때와 같다고 말할 수 없는 자리를 모두 보고한다. 계산한 동적 import 한 건 외에는 경로를 읽지 못한
 * 모든 간선, 검사하는 나무 안의 심볼릭 링크, CommonJS 파일, TypeScript 만 다른 조건으로 푸는 구문
 * (`import … = require(…)` 와 `resolution-mode`)이다.
 */
const unresolvedImport: Rule = (files) => {
	const a = analyze(files);
	const out: Violation[] = [];
	// 검사는 링크의 경로(자리와 접미사)를 보고, Node 와 번들러는 링크가 가리키는 진짜 파일을 부른다.
	// 링크를 따라가 판정하면 같은 파일이 두 자리에서 서로 다른 규칙을 받으므로, 링크는 두지 않는다
	for (const [p, to] of a.links) {
		const message = `심볼릭 링크다(→ ${to}). 검사가 본 경로와 실행 때 부르는 파일이 다르다`;
		out.push({ rule: 'unresolved-import', path: p, line: 1, message });
	}
	for (const p of a.code) {
		if (COMMONJS_FILE.test(p)) {
			const message = 'CommonJS 파일이다. 이 리포의 코드는 ESM 이고, require() 는 import 와 다른 조건으로 풀린다';
			out.push({ rule: 'unresolved-import', path: p, line: 1, message });
		}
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
		// 통과하는 것은 그 파일의 첫 계산한 import() 하나다. require() 는 어디서든 걸린다.
		const loader = p === DYNAMIC_LOADER ? computed.find((c) => c.kind === 'import') : undefined;
		const messages = {
			import: '계산한 주소의 import() 다',
			glob: 'import.meta.glob의 패턴이나 탐색 범위를 정적으로 풀 수 없다',
			'create-require': 'createRequire는 import 그래프를 우회하고 Vite가 그 대상을 번들에 넣지 않는다',
			unknown: 'import 대상의 구문을 해석하지 못했다',
			require: '계산한 주소의 require() 다',
			'require-value': 'require 를 부르지 않고 값으로 넘긴다. 그래프가 따라가지 못한다',
			'import-equals':
				'import … = require(…) 다. TypeScript 는 require 조건으로 풀고 그래프는 import 조건으로 풀어 대상이 갈릴 수 있다',
			'resolution-mode':
				'resolution-mode 를 적었다. TypeScript 만 이 속성으로 풀이 조건을 바꿔 그래프와 다른 대상을 볼 수 있다'
		};
		for (const entry of computed) {
			if (entry !== loader) out.push({ rule: 'unresolved-import', path: p, line: entry.line, message: messages[entry.kind] });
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

/** 표준 Readonly만 벗긴다. Uint8Array에 함수를 더한 교차 타입이나 같은 이름의 지역 클래스는 바이트가 아니다. */
const isBytes = (a: Analysis, type: ts.Type): boolean => {
	let current = type;
	for (let depth = 0; ; depth += 1) {
		if (depth >= MAX_TYPE_DEPTH) throw new InspectionFailure(TOO_DEEP);
		const alias = current.aliasSymbol;
		if (alias?.getName() !== 'Readonly' || !isOutsideSymbol(a, alias)) break;
		const inner = current.aliasTypeArguments?.[0];
		if (!inner) throw new InspectionFailure('Readonly의 타입 인자를 판정하지 못했다');
		current = inner;
	}
	const symbol = current.getSymbol();
	return symbol?.getName() === 'Uint8Array' && isOutsideSymbol(a, symbol);
};

/** 바이트와 그 스트림은 자체 메서드를 포트로 해석하지 않는다. */
const isByteValue = (a: Analysis, t: ts.Type): boolean => {
	const symbol = t.getSymbol();
	if (symbol?.getName() !== 'ReadableStream' || !isOutsideSymbol(a, symbol)) return isBytes(a, t);
	const chunk = typeArgs(a.checker(), t)[0];
	return chunk !== undefined && isBytes(a, chunk);
};

/** 포트의 인자와 반환에서는 JSON 값·바이트·바이트 스트림만 허용한다. */
const portValueFailure = (a: Analysis, root: ts.Type, site: Site): string | undefined => {
	const checker = a.checker();
	return inspectType(checker, root, site, {
		step: (t) => {
			if (t.flags & PLAIN_SCALAR) return 'leaf';
			const invalid = new InspectionFailure('포트로 오갈 수 없는 값이다');
			if (!isObjectType(t) || t.getCallSignatures().length || t.getConstructSignatures().length) throw invalid;
			if (isByteValue(a, t)) return 'leaf';
			const symbol = t.getSymbol();
			if (symbol && (symbol.flags & ts.SymbolFlags.Class)) throw invalid;
			if (symbol && (symbol.flags & ts.SymbolFlags.Interface) && isOutsideSymbol(a, symbol)) throw invalid;
			return 'members';
		}
	});
};

const unwrapPromise = (a: Analysis, t: ts.Type): ts.Type => {
	const symbol = t.getSymbol();
	if (symbol?.getName() === 'Promise' && isOutsideSymbol(a, symbol)) return typeArgs(a.checker(), t)[0] ?? t;
	return t;
};

type PortRoot = { type: ts.Type | undefined; site: Site; alias?: ts.TypeAliasDeclaration };

/** 파일 안의 선언은 비공개여도 검사한다. 재수출은 실제로 내보낸 이름만 ports.ts의 위치에 연결한다. */
const portRoots = (checker: ts.TypeChecker, sf: ts.SourceFile): PortRoot[] => {
	const roots: PortRoot[] = [];
	const stars = new Map<ts.Symbol, ts.ExportDeclaration>();
	for (const statement of sf.statements) {
		if (ts.isTypeAliasDeclaration(statement) || ts.isInterfaceDeclaration(statement)) {
			roots.push({
				type: declaredType(checker, statement),
				site: { node: statement, label: statement.name.text },
				alias: ts.isTypeAliasDeclaration(statement) ? statement : undefined
			});
		} else if (ts.isExportDeclaration(statement) && !statement.exportClause && statement.moduleSpecifier) {
			// export *가 내보낸 심벌의 선언은 원본 파일에 있다.
			const source = checker.getSymbolAtLocation(statement.moduleSpecifier);
			if (source) for (const item of checker.getExportsOfModule(source)) stars.set(item, statement);
		}
	}
	const module = checker.getSymbolAtLocation(sf);
	if (!module) return roots;
	const active = new Set([module]);
	/** export * as 이름은 런타임 객체에서 빠지는 타입 선언까지 모듈의 내보내기 목록에서 찾는다. */
	const collect = (item: ts.Symbol, site: Site): void => {
		const target = item.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(item) : item;
		if (target.flags & ts.SymbolFlags.Module) {
			if (active.has(target)) return;
			active.add(target);
			for (const child of checker.getExportsOfModule(target)) {
				collect(child, { node: site.node, label: `${site.label}.${child.getName()}` });
			}
			active.delete(target);
			if (!(target.flags & ts.SymbolFlags.Function)) return;
		}
		const declaration = target.declarations?.find((d) => ts.isTypeAliasDeclaration(d) || ts.isInterfaceDeclaration(d));
		roots.push({
			type: declaration ? declaredType(checker, declaration) : checker.getTypeOfSymbol(target),
			site,
			alias: declaration && ts.isTypeAliasDeclaration(declaration) ? declaration : undefined
		});
	};
	for (const item of checker.getExportsOfModule(module)) {
		const node = item.declarations?.find((d) => d.getSourceFile() === sf) ?? stars.get(item);
		if (node && (ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node))) continue;
		collect(item, { node: node ?? sf, label: item.getName() });
	}
	return roots;
};

/** 포트 자체의 멤버는 lib에서 상속·매핑해 온 것도 포함한다. 인자와 반환만 데이터로 판정한다. */
const portData: Rule = (files) => {
	const a = analyze(files);
	const out: Violation[] = [];
	for (const { path: p, sf } of typeFiles(a, ['ports'])) {
		const checker = a.checker();
		const bad = ({ node, label }: Site, message: string): void => {
			out.push({ rule: 'port-data', path: p, line: lineOf(sf, node), message: `${label}: ${message}` });
		};
		/** 인자 하나가 잘못됐어도 나머지 인자와 반환을 독립적으로 확인한다. */
		const checkData = (t: ts.Type, site: Site, what: string): void => {
			const failure = portValueFailure(a, t, site);
			if (failure) bad(site, `${what} ${failure}`);
		};
		for (const { type: root, site: start, alias } of portRoots(checker, sf)) {
			const failure = inspectType(checker, root, start, {
				step: (t, site) => {
					if (t.flags & (PLAIN_SCALAR | ts.TypeFlags.TypeParameter)) return 'leaf';
					if (isByteValue(a, t)) return 'leaf';
					if (t === root && alias) {
						// Promise의 then·catch는 포트가 아니다. 제네릭 별칭은 반환 자리에서 구체화한 뒤 검사한다.
						const result = unwrapPromise(a, t);
						if (result !== t) {
							if (!alias.typeParameters?.length) checkData(result, site, '돌려주는 값이');
							return 'leaf';
						}
						// 독립된 ArrayBuffer 별칭은 포트가 아니다. 인자·반환으로 쓰면 데이터 규칙이 거절한다.
						if (t.getSymbol()?.getName() === 'ArrayBuffer' && isOutsideSymbol(a, t.getSymbol())) return 'leaf';
					}
					if (t.getConstructSignatures().length) bad(site, '생성자 시그니처는 포트가 아니다');
					return 'members';
				},
				signature: (signature, site) => {
					for (const param of signature.getParameters()) {
						checkData(checker.getTypeOfSymbol(param), site, `인자 ${param.getName()} 가`);
					}
					checkData(unwrapPromise(a, signature.getReturnType()), site, '돌려주는 값이');
				}
			});
			if (failure) bad(start, failure);
		}
	}
	return uniq(out);
};

// ---------- hub-ui 의 바깥 통신 ----------

// hub-ui 는 값을 props 로만 받는다(ADR-0017 규칙 1). 서버·다른 창과 오가는 전역 API 를 쓰지 않는다
const IO_GLOBALS = ['fetch', 'EventSource', 'WebSocket', 'BroadcastChannel', 'XMLHttpRequest'];
// 전역 API 를 속성으로 가진 전역 값(window.fetch, globalThis['WebSocket'])
const GLOBAL_HOLDERS = ['globalThis', 'window', 'self', 'global'];

/**
 * hub-ui 의 파일(.svelte 의 스크립트와 템플릿 식 포함)이 전역 통신 API 를 쓰지 않는다.
 * 값 자리의 이름(부르기, new, 값으로 넘기기)과 전역 값의 속성을 본다. 타입 자리, 속성 이름, 객체의 열쇠는 쓰는 것이 아니다.
 * 같은 이름의 지역 값도 거절한다. 이름을 바꿔 쓰면 되고, 그래야 읽는 사람이 전역 API 와 헷갈리지 않는다.
 */
const hubUiNoIo: Rule = (files) => {
	const a = analyze(files);
	const out: Violation[] = [];
	// 이름 대신 선언을 따라가야 같은 이름의 매개변수나 다른 블록의 지역 값을 섞지 않는다.
	const checker = a.checker();
	const isHolder = (node: ts.Expression, seen = new Set<ts.Node>()): boolean => {
		if (seen.has(node)) return false;
		seen.add(node);
		if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isTypeAssertionExpression(node) ||
			ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node)) return isHolder(node.expression, seen);
		if (ts.isPropertyAccessExpression(node)) return GLOBAL_HOLDERS.includes(node.name.text) && isHolder(node.expression, seen);
		if (!ts.isIdentifier(node)) return false;
		if (GLOBAL_HOLDERS.includes(node.text)) return true;
		const decl = checker.getSymbolAtLocation(node)?.valueDeclaration;
		return decl !== undefined && ts.isVariableDeclaration(decl) && decl.initializer !== undefined && isHolder(decl.initializer, seen);
	};
	for (const p of a.code.filter(isHubUi)) {
		const sf = a.programFile(p);
		if (!sf) throw new Error(`타입 프로그램에 없는 코드 파일이다: ${p}`);
		const report = (node: ts.Node, name: string): void => {
			out.push({ rule: 'hub-ui-no-io', path: p, line: lineOf(sf, node), message: `hub-ui 가 ${name} 를 쓴다` });
		};
		const visit = (node: ts.Node): void => {
			if (ts.isPartOfTypeNode(node)) return;
			if (ts.isIdentifier(node) && IO_GLOBALS.includes(node.text) && !isNamePosition(node)) report(node, node.text);
			if (ts.isPropertyAccessExpression(node) && IO_GLOBALS.includes(node.name.text) && isHolder(node.expression)) {
				report(node, node.name.text);
			}
			if (ts.isVariableDeclaration(node) && ts.isObjectBindingPattern(node.name) && node.initializer && isHolder(node.initializer)) {
				for (const binding of node.name.elements) {
					const key = binding.propertyName ?? binding.name;
					if ((ts.isIdentifier(key) || ts.isStringLiteralLike(key)) && IO_GLOBALS.includes(key.text)) report(key, key.text);
				}
			}
			if (ts.isElementAccessExpression(node) && isHolder(node.expression)) {
				const key = node.argumentExpression;
				if (ts.isStringLiteralLike(key) && IO_GLOBALS.includes(key.text)) report(node, key.text);
			}
			ts.forEachChild(node, visit);
		};
		visit(sf);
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
	'port-data': portData,
	'hub-ui-no-io': hubUiNoIo
};
