import { flushSync, mount, unmount, type ComponentProps } from 'svelte';
import SyncStatus from './SyncStatus.svelte';

// 머리줄 없이 동기화 상태만 띄운다. sync-conflict.test.ts 만 부른다. 시험 파일은 화면을 띄우는 패키지를 부를 수 없어 .client.ts 를 단다.
export function showSyncStatus(props: ComponentProps<typeof SyncStatus>) {
	const screen = mount(SyncStatus, { target: document.body, props });
	flushSync();
	return () => unmount(screen);
}
