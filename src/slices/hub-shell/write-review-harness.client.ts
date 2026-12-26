import { flushSync, mount, unmount } from 'svelte';
import WriteReview from './WriteReview.svelte';

// 허브 틀 없이 쓰기 중지 배너만 띄운다. write-review-banner.test.ts 만 부른다. 시험 파일은 화면을 띄우는 패키지를 부를 수 없어 .client.ts 를 단다.
export function showWriteReview() {
	const screen = mount(WriteReview, { target: document.body, props: { focusMain: () => {} } });
	flushSync();
	return () => unmount(screen);
}
