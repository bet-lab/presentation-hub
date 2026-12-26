import { createRawSnippet, flushSync, mount, unmount } from 'svelte';
import AssetScreen from './AssetScreen.svelte';

// 애셋 화면을 문서에 붙이지 않고 띄운다. asset-screen.test.ts 만 부른다. 시험 파일은 화면을 띄우는 패키지를 부를 수 없어 .client.ts 를 단다.
export function showAssets(eventsUrl: string, search = '', move: (search: string) => Promise<void> = async () => {}) {
	const target = document.createElement('div');
	const screen = mount(AssetScreen, { target, props: {
		api: '/api/library', eventsUrl, move, library: '/library', decks: '/decks', search,
		requests: createRawSnippet(() => ({ render: () => '<i></i>' }))
	} });
	flushSync();
	return { target, close: () => unmount(screen) };
}
