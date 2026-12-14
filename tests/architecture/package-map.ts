// package.json 의 exports·imports 풀이. 그래프와 디스크를 모르는 순수 함수다.
//
// Node 의 풀이(PACKAGE_EXPORTS_RESOLVE, PACKAGE_IMPORTS_RESOLVE, PACKAGE_TARGET_RESOLVE)를 따른다.
// 조건은 고정한 우선순위가 아니라 객체에 적힌 차례로 보고, 켜진 조건 가운데 처음 맞는 것을 고른다.
// 패턴은 적힌 차례가 아니라 `*` 앞부분이 긴 것부터 맞춘다. 대상이 null 이면 내주지 않는다는 뜻이다.
//
// 원칙은 하나다. 이 검사가 Node 나 번들러와 다르게 풀 수 있는 꼴은 추측하지 않고 `invalid` 로 돌려준다.
// Node 가 오류로 끝내는 꼴(틀린 대상, 숫자 꼴 열쇠, 섞어 적은 열쇠)과, Node 는 넘어가거나 경고만 내지만
// 다른 풀이기가 같다고 말할 수 없는 꼴(배열 안의 틀린 대상, 빈 마디, 퍼센트 부호화)이 여기에 든다.
// 그래프는 `invalid` 와 `split` 을 풀리지 않은 import 로 두고, unresolved-import 가 드러낸다.

export type Conditions = ReadonlySet<string>;

export type Mapped =
	/** 패키지 폴더를 기준으로 한 `./` 경로 */
	| { kind: 'file'; target: string }
	/** imports 만: 다른 패키지의 이름 */
	| { kind: 'package'; spec: string }
	/** 내주지 않는다(맞는 열쇠나 조건이 없거나 null 로 막았다) */
	| { kind: 'none' }
	/** Node 가 받지 않거나, 풀이기마다 다르게 풀 수 있는 꼴 */
	| { kind: 'invalid'; reason: string };

/** 실행 환경마다 푼 답이 서로 다르면 split 이다. */
export type Agreed = Mapped | { kind: 'split' };

/** 부르는 구문. import(정적·동적 import, 다시 내보내기)와 CommonJS 의 require() */
export type How = 'import' | 'require';

/**
 * 이 리포의 코드가 풀리는 실행 환경마다 켜지는 조건. `default` 는 어디서나 맞는다.
 * `types` 는 TypeScript 만 켜므로 어디에도 없다.
 */
const environments = (how: How): Conditions[] => [
	// Vite 가 브라우저 번들을 묶을 때(Svelte 플러그인이 svelte 를 더한다). 개발과 빌드
	new Set(['svelte', 'browser', 'module', how, 'development']),
	new Set(['svelte', 'browser', 'module', how, 'production']),
	// Vite 가 서버 쪽 번들(SSR, 빌더)을 묶을 때
	new Set(['svelte', 'node', 'module', how, 'development']),
	new Set(['svelte', 'node', 'module', how, 'production']),
	// 번들에 넣지 않은 모듈을 Node 가 직접 풀 때
	new Set(['node', how, 'module-sync', 'node-addons'])
];

/**
 * import 로 부른 간선은 import 조건의 환경에서, require() 로 부른 간선은 두 조건의 환경 모두에서 푼다.
 * require() 는 Node 에서는 require 조건으로 풀리지만 번들러가 그 호출을 import 로 바꿔 묶을 수도 있다.
 */
export const ENVIRONMENTS: Record<How, Conditions[]> = {
	import: environments('import'),
	require: [...environments('import'), ...environments('require')]
};

const isObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

const invalid = (reason: string): Mapped => ({ kind: 'invalid', reason });
const NONE: Mapped = { kind: 'none' };

const FORBIDDEN_SEGMENTS = new Set(['', '.', '..', 'node_modules']);

/**
 * 경로 조각에 패키지 밖이나 다른 패키지를 가리킬 수 있는 마디가 있는가.
 * Node 는 `.`·`..`·`node_modules` 마디(대소문자와 퍼센트 부호화를 가리지 않는다)를 오류로 보고 빈 마디는 경고만 낸다.
 * 부호화한 글자가 무엇인지 따지지 않고 `%` 가 있으면 받지 않는다. 역슬래시도 마디를 가르는 글자라 받지 않는다.
 */
const doubtfulPath = (rest: string): string | null => {
	if (rest.includes('%')) return '퍼센트 부호화가 있다';
	if (rest.includes('\\')) return '역슬래시가 있다';
	const bad = rest.split('/').find((part) => FORBIDDEN_SEGMENTS.has(part.toLowerCase()));
	if (bad === undefined) return null;
	return bad === '' ? '빈 마디가 있다' : `${bad} 마디가 있다`;
};

// ECMA-262 의 배열 색인: 0 이상 2**32-2 이하의 정수를 적은 가장 짧은 글자
const isArrayIndex = (key: string): boolean => /^(0|[1-9]\d*)$/.test(key) && Number(key) < 2 ** 32 - 1;

/** 대상 하나를 푼 결과. skip 은 맞는 조건이 없어 바깥의 다음 조건으로 넘어간다는 뜻이다. */
type Step = Mapped | { kind: 'skip' };

const resolveTarget = (target: unknown, match: string | null, isImports: boolean, conditions: Conditions): Step => {
	if (typeof target === 'string') {
		const filled = match === null ? target : target.replaceAll('*', match);
		if (!target.startsWith('./')) {
			if (!isImports) return invalid(`./ 로 시작하지 않는 대상: ${target}`);
			if (target.startsWith('../') || target.startsWith('/') || URL.canParse(target)) {
				return invalid(`패키지 밖의 경로나 URL 을 가리키는 대상: ${target}`);
			}
			return { kind: 'package', spec: filled };
		}
		const doubt = doubtfulPath(target.slice(2));
		if (doubt !== null) return invalid(`대상 ${target} 에 ${doubt}`);
		if (match !== null) {
			const piece = doubtfulPath(match);
			if (piece !== null) return invalid(`패턴에 맞춘 조각 ${match} 에 ${piece}`);
		}
		return { kind: 'file', target: filled };
	}
	if (target === null) return NONE;
	if (Array.isArray(target)) {
		// 빈 배열은 내주지 않는다는 뜻이다. 맞는 조건이 없는 것과 달라, 바깥의 다음 조건으로 넘어가지 않는다
		if (target.length === 0) return NONE;
		let refused = false;
		for (const item of target) {
			const step = resolveTarget(item, match, isImports, conditions);
			// Node 는 틀린 대상을 넘어가 다음 항목을 고른다. 다른 풀이기가 같은 항목을 고른다고 말할 수 없어 여기서 멈춘다
			if (step.kind === 'invalid') return invalid(`배열 안의 틀린 대상(${step.reason})`);
			if (step.kind === 'file' || step.kind === 'package') return step;
			if (step.kind === 'none') refused = true;
		}
		return refused ? NONE : { kind: 'skip' };
	}
	if (!isObject(target)) return invalid(`문자열·객체·배열·null 이 아닌 대상: ${JSON.stringify(target)}`);
	const index = Object.keys(target).find(isArrayIndex);
	if (index !== undefined) return invalid(`조건 객체에 숫자 꼴 열쇠가 있다: ${index}`);
	for (const [condition, inner] of Object.entries(target)) {
		if (condition !== 'default' && !conditions.has(condition)) continue;
		const step = resolveTarget(inner, match, isImports, conditions);
		if (step.kind !== 'skip') return step;
	}
	return { kind: 'skip' };
};

const settle = (step: Step): Mapped => (step.kind === 'skip' ? NONE : step);

// Node 의 PATTERN_KEY_COMPARE: `*` 앞부분이 긴 패턴이 먼저고, 같으면 전체가 긴 패턴이 먼저다
const comparePatterns = (a: string, b: string): number => {
	const baseA = a.indexOf('*') + 1;
	const baseB = b.indexOf('*') + 1;
	if (baseA !== baseB) return baseB - baseA;
	return b.length - a.length;
};

/** 표(exports 의 하위 경로 표나 imports)에서 열쇠 하나를 푼다. 글자 그대로의 열쇠가 패턴보다 먼저다. */
const resolveKey = (map: Record<string, unknown>, key: string, isImports: boolean, conditions: Conditions): Mapped => {
	if (key.endsWith('/')) return invalid(`/ 로 끝나는 이름: ${key}`);
	if (Object.hasOwn(map, key) && !key.includes('*')) return settle(resolveTarget(map[key], null, isImports, conditions));
	const patterns = Object.keys(map)
		.filter((pattern) => pattern.includes('*') && pattern.indexOf('*') === pattern.lastIndexOf('*'))
		.sort(comparePatterns);
	for (const pattern of patterns) {
		const star = pattern.indexOf('*');
		const head = pattern.slice(0, star);
		const tail = pattern.slice(star + 1);
		if (!key.startsWith(head) || key === head) continue;
		if (tail !== '' && !(key.endsWith(tail) && key.length >= pattern.length)) continue;
		// 처음 맞은 패턴이 답이다. 그 대상이 null 이어도 덜 구체적인 패턴으로 넘어가지 않는다
		const match = key.slice(head.length, key.length - tail.length);
		return settle(resolveTarget(map[pattern], match, isImports, conditions));
	}
	return NONE;
};

/** exports 에서 하위 경로(`.` 이나 `./이름`)를 한 환경의 조건으로 푼다. */
export const resolveExports = (exports: unknown, subpath: string, conditions: Conditions): Mapped => {
	const keys = isObject(exports) ? Object.keys(exports) : [];
	const dotted = keys.filter((key) => key.startsWith('.')).length;
	if (dotted > 0 && dotted < keys.length) return invalid('하위 경로 열쇠와 조건 열쇠를 섞어 적은 exports');
	if (dotted > 0 && isObject(exports)) return resolveKey(exports, subpath, false, conditions);
	// 열쇠 없이 적은 exports(문자열, 배열, 조건 객체)는 뿌리만 내준다
	return subpath === '.' ? settle(resolveTarget(exports, null, false, conditions)) : NONE;
};

/** imports 에서 `#이름` 을 한 환경의 조건으로 푼다. */
export const resolveImports = (imports: unknown, spec: string, conditions: Conditions): Mapped => {
	// `#/` 로 시작하는 이름을 받는지는 Node 의 판마다 다르다
	if (spec === '#' || spec.startsWith('#/')) return invalid(`# 하나나 #/ 로 시작하는 이름: ${spec}`);
	return isObject(imports) ? resolveKey(imports, spec, true, conditions) : NONE;
};

const same = (a: Mapped, b: Mapped): boolean =>
	a.kind === b.kind &&
	(a.kind !== 'file' || (b.kind === 'file' && a.target === b.target)) &&
	(a.kind !== 'package' || (b.kind === 'package' && a.spec === b.spec));

/** 모든 환경이 같은 답을 냈으면 그 답을, 갈리면 split 을 돌려준다. 틀린 꼴은 어느 환경에서 났든 틀린 꼴이다. */
const agreed = (answers: Mapped[]): Agreed => {
	const bad = answers.find((answer) => answer.kind === 'invalid');
	if (bad !== undefined) return bad;
	const [first] = answers;
	if (first === undefined) return NONE;
	return answers.every((answer) => same(answer, first)) ? first : { kind: 'split' };
};

/** exports 의 하위 경로를 그 구문이 풀리는 모든 환경에서 푼다. */
export const exportsEverywhere = (exports: unknown, subpath: string, how: How): Agreed =>
	agreed(ENVIRONMENTS[how].map((conditions) => resolveExports(exports, subpath, conditions)));

/** imports 의 `#이름` 을 그 구문이 풀리는 모든 환경에서 푼다. */
export const importsEverywhere = (imports: unknown, spec: string, how: How): Agreed =>
	agreed(ENVIRONMENTS[how].map((conditions) => resolveImports(imports, spec, conditions)));
