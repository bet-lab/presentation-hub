import { createRawSnippet, flushSync, mount, unmount, type ComponentProps } from 'svelte';
import ThemeCompare from './ThemeCompare.svelte';

// 테마 화면을 문서에 붙이지 않고 띄운다. first-read.test.ts 와 apply-theme.test.ts 만 부른다. 시험 파일은 화면을 띄우는 패키지를 부를 수 없어 .client.ts 를 단다.
type Props = ComponentProps<typeof ThemeCompare>;

/** 요청 칸은 이 시험에서 보지 않는다. */
export function showThemes(props: Omit<Props, 'requests' | 'Sources'>) {
	const target = document.createElement('div');
	const requests = createRawSnippet(() => ({ render: () => '<i></i>' }));
	const view = mount(ThemeCompare, { target, props: { ...props, requests, Sources: Object.assign(() => ({}), {}) } });
	flushSync();
	return { target, close: () => unmount(view) };
}
