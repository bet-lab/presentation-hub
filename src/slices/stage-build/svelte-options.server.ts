// 장면 컴포넌트를 컴파일하는 옵션. 빌더(vite-plugin-svelte)와 장면 CSS 검사가 같은 옵션으로 컴파일하도록 한 곳에 둔다.
import type { CompileOptions } from 'svelte/compiler';

/**
 * 둘러싼 NODE_ENV(시험은 test)와 상관없이 운영판으로 컴파일한다. 개발판은 컴포넌트 파일의 절대 경로를 코드에 실어,
 * 그 경로가 플레이어와 구운 HTML 에 닿는다
 */
export const SCENE_COMPILER_OPTIONS = { dev: false } satisfies CompileOptions;

/** 라이브러리(node_modules) 밖의 파일은 runes 모드로 컴파일한다 */
export const sceneDynamicOptions = (filename: string): CompileOptions | undefined =>
	filename.split(/[/\\]/).includes('node_modules') ? undefined : { runes: true };
