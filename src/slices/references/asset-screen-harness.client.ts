import { createRawSnippet, flushSync, mount, unmount } from 'svelte';
import AssetScreen from './AssetScreen.svelte';

// 애셋 화면을 본문(<main>) 안에 띄운다. 초점은 문서에 붙은 요소에만 간다. asset-screen.test.ts 만 부른다. 시험 파일은 화면을 띄우는 패키지를 부를 수 없어 .client.ts 를 단다.
export function showAssets(eventsUrl: string, search = '', move: (search: string) => Promise<void> = async () => {}) {
	// 시험의 문서에는 스크롤이 없다
	Element.prototype.scrollIntoView = () => {};
	const target = document.createElement('main');
	target.tabIndex = -1;
	document.body.append(target);
	const screen = mount(AssetScreen, { target, props: {
		api: '/api/library', eventsUrl, move, library: '/library', decks: '/decks', themes: '/themes', examples: '/api/examples', search,
		requests: createRawSnippet(() => ({ render: () => '<i></i>' }))
	} });
	flushSync();
	return { target, close: async () => { await unmount(screen); target.remove(); } };
}
