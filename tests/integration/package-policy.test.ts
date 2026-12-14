import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { sep } from 'node:path';
import { expect, it } from 'vitest';

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
// 정확한 판 하나: 범위 기호나 별칭 없이 x.y.z 만 허용한다
const EXACT = /^\d+\.\d+\.\d+$/;

it('engines.node 는 >=22.17 이다', () => {
	expect(pkg.engines.node).toBe('>=22.17');
});

it('typescript 는 ~6.0 범위다', () => {
	expect(pkg.dependencies.typescript).toMatch(/^~6\.0\.\d+$/);
});

it('빌더가 실행 중에 부르는 typescript 와 svelte(컴파일러)는 dependencies 에 있다', () => {
	// 프로덕션 설치(--prod)만 한 허브에서도 빌더가 장면 파일을 검사한다
	for (const name of ['typescript', 'svelte']) {
		expect(pkg.dependencies, name).toHaveProperty(name);
		expect(pkg.devDependencies ?? {}, name).not.toHaveProperty(name);
	}
});

// 의존성을 적는 칸 전부. 0.x 판 고정은 어느 칸에 적었든 같다
const DEP_FIELDS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];

/** 주 판이 0 인 판 적기인가. 앞의 범위 기호(^ ~ >= > <= < =)를 벗기고 본다. 0.x·0.* 같은 와일드카드도 0.x 다 */
const isZeroMajor = (range: string): boolean => /^v?0(?:\.|$)/.test(range.trim().replace(/^(?:[\^~]|[<>]=?|=)\s*/, ''));

it('0.x 판 의존성(cn 등)은 범위 기호 없이 정확한 판이다', () => {
	// 판별 함수가 범위 기호(^, ~, >=, x, *)를 붙인 0.x 를 모두 0.x 로 보고, 정확한 판만 통과시키는지 먼저 본다
	for (const range of ['^0.5.2', '~0.5.2', '>=0.5.2', '0.x', '0.5.x', '0.*', '0']) {
		expect(isZeroMajor(range), range).toBe(true);
		expect(range, range).not.toMatch(EXACT);
	}
	expect(isZeroMajor('0.5.2')).toBe(true);
	for (const range of ['^1.0.0', '10.0.0', 'workspace:*', '~6.0.3']) expect(isZeroMajor(range), range).toBe(false);

	// 0.x 는 마이너가 호환을 깨므로 판을 고정한다
	const zero: string[] = [];
	for (const field of DEP_FIELDS) {
		const deps: Record<string, string> = pkg[field] ?? {};
		for (const [name, range] of Object.entries(deps)) {
			if (!isZeroMajor(range)) continue;
			zero.push(name);
			expect(range, `${field}.${name}`).toMatch(EXACT);
		}
	}
	// 허브 화면의 클래스 합치기(cn)가 0.x 판이다. 이 칸이 비면 시험이 아무것도 보지 않는다
	expect(zero).toContain('cn');
});

// 허브 토큰 두 파일(허브 화면 계획 4.1절). 색 값과 px 글자 크기는 이 둘에만 둔다
const TOKEN_FILES = ['src/hub-ui/styles/tokens.css', 'src/hub-ui/styles/theme.css'];
// shadcn-svelte CLI 가 만든 부품. 손으로 고치지 않으므로 이 검사에서 뺀다(ADR-0017 규칙 4)
const GENERATED = 'src/hub-ui/ui/';
// 1단계 장면 화면(/scenes/)은 hub-ui 없이 그 컴포넌트의 작은 CSS로 그린다(Handbook 「장면 화면」).
// 8b 가 이 화면을 hub-ui 로 다시 지으면 이 예외를 지운다. 그 전에 hub-ui 를 쓰기 시작하면 아래 시험이 실패한다
const STAGE_1_SCREENS = ['src/slices/scene-catalog/SceneList.svelte'];

const listFiles = (dir: string): string[] =>
	existsSync(dir)
		? readdirSync(dir, { recursive: true, encoding: 'utf8' })
				.map((name) => `${dir}/${name.split(sep).join('/')}`)
				.filter((p) => statSync(p).isFile())
		: [];

/** 허브 화면의 소스: hub-ui(만든 부품 제외), 라우트, 슬라이스의 화면 파일과 CSS. hub.css 의 @source 와 같은 자리다 */
const hubSources = (): string[] =>
	[
		...listFiles('src/hub-ui').filter((p) => !p.startsWith(GENERATED)),
		...listFiles('src/routes'),
		...listFiles('src/slices').filter((p) => /\.(svelte|svelte\.ts|css)$/.test(p))
	].sort();

/** 주석을 지운다. 줄 주석은 줄 처음이나 공백 뒤의 // 만 본다(url(https://…) 를 지우지 않게) */
const stripComments = (text: string): string =>
	text
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/(^|\s)\/\/.*$/gm, '$1');

// 색 리터럴: hex(#rgb, #rgba, #rrggbb, #rrggbbaa), CSS 색 함수. HTML 문자 참조(&#123;)와
// 클래스의 비공개 멤버(this.#add, #add = …, #add(…))는 hex 가 아니다
const HEX = /(?<![\w&.-])#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])(?!\s*[=(])/gi;
const COLOR_FUNCTION = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/gi;
// px 글자 크기: font-size·font 선언, Tailwind 의 임의 값(text-[13px], text-[length:13px])
const PX_FONT = /\bfont(?:-size)?\s*:[^;}"]*?\d(?:\.\d+)?px|\btext-\[(?:length:)?\s*\d+(?:\.\d+)?px\s*\]/gi;

const tokenValues = (text: string): string[] => {
	const clean = stripComments(text);
	return [...clean.matchAll(HEX), ...clean.matchAll(COLOR_FUNCTION), ...clean.matchAll(PX_FONT)].map((m) => m[0]);
};

it('허브 토큰 두 파일만 값을 가진다', () => {
	// 찾는 식이 값을 잡고 값 아닌 것을 지나치는지 먼저 본다
	for (const text of [
		'color: #1b1b1b;',
		'border: 1px solid #FFF;',
		'background: oklch(1 0 0);',
		'box-shadow: 0 0 0 rgb(0 0 0 / 10%);',
		'font-size: 13px;',
		'font: 600 15px/1.25 sans-serif;',
		'<p class="text-[13px] bg-[#fafafa]">',
		'<p class="text-[length:12px]">'
	]) {
		expect(tokenValues(text), text).not.toEqual([]);
	}
	for (const text of [
		'color: var(--foreground);',
		'font-size: var(--text-sm);',
		'padding: 8px;',
		'<p class="text-sm bg-background">&#123;</p>',
		'/* #fff oklch(1 0 0) */',
		'background: url(https://example.test/a.png);',
		'class A { #add = 1; #bad() { return this.#add; } }'
	]) {
		expect(tokenValues(text), text).toEqual([]);
	}

	// 값은 토큰 파일에 있다: 밝게(:root)와 어둡게(.dark)가 모두 색을 가진다
	const tokens = readFileSync(TOKEN_FILES[0] ?? '', 'utf8');
	expect(tokens).toMatch(/:root\s*\{[^}]*oklch\(/);
	expect(tokens).toMatch(/\.dark\s*\{[^}]*oklch\(/);

	const sources = hubSources();
	// 보는 자리가 비면 시험이 아무것도 보지 않는다
	for (const p of ['src/hub-ui/styles/hub.css', 'src/hub-ui/cn.ts', 'src/hub-ui/parts/HubProviders.svelte']) {
		expect(sources).toContain(p);
	}
	const found = sources
		.filter((p) => !TOKEN_FILES.includes(p) && !STAGE_1_SCREENS.includes(p))
		.flatMap((p) => tokenValues(readFileSync(p, 'utf8')).map((value) => `${p}: ${value}`));
	expect(found).toEqual([]);

	// 예외로 둔 1단계 화면은 hub-ui 를 쓰지 않는다. 쓰기 시작하면 예외를 지우고 토큰으로 옮긴다
	for (const p of STAGE_1_SCREENS) {
		expect(existsSync(p), p).toBe(true);
		expect(readFileSync(p, 'utf8'), p).not.toMatch(/\$hub-ui|hub-ui\//);
	}
});

it('pnpm 작업 공간은 src/scene-kit 하나만 담는다', () => {
	const text = readFileSync('pnpm-workspace.yaml', 'utf8');
	const packages = [...text.matchAll(/^\s*-\s*['"]?([^'"\s]+)['"]?\s*$/gm)].map((m) => m[1]);
	expect(packages).toEqual(['src/scene-kit']);
	// 예제 내용은 제 package.json 과 잠금 파일을 가진 따로 설치되는 패키지다
	expect(existsSync('examples/content/package.json')).toBe(true);
	expect(existsSync('examples/content/pnpm-lock.yaml')).toBe(true);
});

it('.node-version, CI 의 node-version, packageManager 가 정확한 판 하나씩이고 서로 맞는다', () => {
	const nodeVersion = readFileSync('.node-version', 'utf8').trim();
	expect(nodeVersion).toMatch(EXACT);

	// CI 는 setup-node 가 .node-version 을 읽게 한다. 그러면 CI 의 판은 .node-version 하나뿐이다
	const ci = readFileSync('.github/workflows/ci.yml', 'utf8');
	const setups = ci.match(/uses: actions\/setup-node@/g) ?? [];
	const fileRefs = ci.match(/node-version-file: \.node-version\s*$/gm) ?? [];
	expect(setups.length).toBeGreaterThan(0);
	expect(fileRefs.length).toBe(setups.length);
	expect(ci).not.toMatch(/^\s*node-version:/m);

	expect(pkg.packageManager).toMatch(/^pnpm@\d+\.\d+\.\d+$/);
});
