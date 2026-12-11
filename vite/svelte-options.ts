import type { CompileOptions } from 'svelte/compiler';

// 허브(vite.config.ts 의 sveltekit())와 굽기(scripts/bake/build.ts)가 함께 쓰는 Svelte 컴파일 옵션.
// 라이브러리(node_modules) 밖의 파일은 runes 모드로 컴파일한다. Svelte 6 에서는 뺄 수 있다.
export function svelteCompilerOptions(): Omit<CompileOptions, 'filename' | 'format' | 'generate'> {
	return {
		runes: ({ filename }) => (filename.split(/[/\\]/).includes('node_modules') ? undefined : true)
	};
}
