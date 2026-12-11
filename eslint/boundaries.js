// import 경계 규칙. 편집할 때 일찍 알리는 층이다.
// 실제로 막는 것은 장면 플러그인의 resolveId 이고, 2단계의 check:scenes 도 같은 규칙을 쓴다.

const ENGINE_SIDE = 'engine|editor|server|library|requests|hub|transitions';

// 글자 그대로의 import('…') 도 정적 import 와 같은 패턴으로 막는다.
// no-restricted-syntax 는 뒤의 설정이 앞의 것을 통째로 덮으므로 그룹마다 한 번에 만든다.
const literalImport = ({ regex, message }) => ({
	selector: `ImportExpression[source.type='Literal'][source.value=/${regex.replaceAll('/', '\\/')}/]`,
	message
});

const deckRule = {
	paths: [{ name: 'svelte', message: 'deck·timeline 은 Svelte 에 기대지 않는다.' }],
	patterns: [
		{ regex: '^svelte/', message: 'deck·timeline 은 Svelte 에 기대지 않는다.' },
		{ regex: '^\\$app/', message: 'deck·timeline 은 SvelteKit 에 기대지 않는다.' },
		{ regex: '^node:', message: 'deck·timeline 은 Node 내장 모듈에 기대지 않는다.' },
		{ regex: '\\.svelte$', message: 'deck·timeline 은 컴포넌트를 부르지 않는다.' },
		{ regex: `^#lib/(${ENGINE_SIDE})/`, message: 'deck·timeline 은 엔진·편집기·서버 쪽을 부르지 않는다.' },
		{
			regex: '^#lib/scene-kit/',
			allowTypeImports: true,
			message: 'scene-kit 은 타입만 가져올 수 있다.'
		}
	]
};

const deckDynamic = [
	{ regex: '^svelte$', message: 'deck·timeline 은 Svelte 에 기대지 않는다.' },
	...deckRule.patterns.filter((p) => !p.allowTypeImports)
].map(literalImport);

const sceneRule = {
	patterns: [
		{ regex: '^#lib/', message: '장면은 허브 내부(#lib)를 부르지 않는다. @presentation-hub/scene-kit 을 쓴다.' },
		{ regex: '^\\$lib/', message: '장면은 허브 내부($lib)를 부르지 않는다.' },
		{ regex: '^\\$app/', message: '장면은 SvelteKit($app)을 부르지 않는다.' },
		{ regex: '^/', message: '장면은 절대 경로를 부르지 않는다.' },
		{
			regex: '^(\\.\\./)+(src|lib|routes|vite|scripts|eslint|tests|examples|node_modules)(/|$)',
			message: '장면은 장면 뿌리 밖의 허브 파일로 가는 상대 경로를 쓰지 않는다.'
		}
	]
};

const serverRule = {
	patterns: [{ regex: '^#lib/server/', message: '서버 전용 코드는 서버 파일에서만 부른다.' }]
};

/**
 * @param {{ sceneFiles: string[] }} o 장면 파일 glob
 * @returns {import('eslint').Linter.Config[]}
 */
export function boundaryConfigs(o) {
	return [
		{
			// 뒤의 설정이 같은 규칙을 통째로 덮으므로, 가장 넓은 것을 먼저 둔다.
			name: 'boundaries/server',
			files: ['src/**'],
			ignores: [
				'src/lib/server/**',
				'**/*.server.ts',
				'src/routes/**/+server.ts',
				'src/hooks.server.ts'
			],
			rules: { '@typescript-eslint/no-restricted-imports': ['error', serverRule] }
		},
		{
			name: 'boundaries/deck-timeline',
			files: ['src/lib/deck/**', 'src/lib/timeline/**'],
			rules: {
				'@typescript-eslint/no-restricted-imports': ['error', deckRule],
				'no-restricted-syntax': ['error', ...deckDynamic]
			}
		},
		{
			name: 'boundaries/scenes',
			files: o.sceneFiles,
			rules: {
				'@typescript-eslint/no-restricted-imports': ['error', sceneRule],
				'no-restricted-globals': [
					'error',
					{ name: 'fetch', message: '장면은 매체를 fetch 로 읽지 않는다. useMedia() 를 쓴다.' },
					{ name: 'XMLHttpRequest', message: '장면은 네트워크를 부르지 않는다.' }
				],
				'no-restricted-properties': [
					'error',
					{ object: 'Math', property: 'random', message: '장면은 Math.random 을 쓰지 않는다. 같은 입력이 같은 화면을 내야 한다.' },
					// no-restricted-globals 는 맨 이름 fetch 만 잡는다. 전역 객체를 거쳐 부르는 꼴도 막는다.
					...['globalThis', 'window', 'self'].map((object) => ({
						object,
						property: 'fetch',
						message: '장면은 매체를 fetch 로 읽지 않는다. useMedia() 를 쓴다.'
					}))
				],
				'no-restricted-syntax': [
					'error',
					...sceneRule.patterns.map(literalImport),
					{
						selector: "ImportExpression[source.type!='Literal']",
						message: '이름을 계산하는 import() 는 쓰지 않는다. 글자 그대로의 경로만 쓴다.'
					},
					// 이름은 glob 하나다. glob 으로 시작하기만 하는 다른 이름(import.meta.globalSettings 등)은 막지 않는다.
					// 장면 플러그인의 검사(meta-url.ts)와 같은 꼴만 막는다. import.meta.glob 과 import.meta['glob'] 은 막고,
					// 변수로 계산하는 import.meta[glob] 은 막지 않는다.
					...[
						"[computed=false][property.name='glob']",
						"[computed=true][property.type='Literal'][property.value='glob']"
					].map((property) => ({
						selector: `MemberExpression[object.type='MetaProperty'][object.meta.name='import']${property}`,
						message: '장면은 import.meta.glob 을 쓰지 않는다. 찾은 파일의 이름은 import 검사를 거치지 않는다.'
					}))
				]
			}
		}
	];
}
