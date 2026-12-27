import { flushSync, mount, unmount } from 'svelte';
import DeckGrid from './DeckGrid.svelte';
import DeckTable from './DeckTable.svelte';
import type { DeckSort } from './list-view.values.ts';
import type { DeckListJson } from './list.wire.ts';

const actions = { editUrl: (id: string) => '/' + id + '/edit', presentUrl: (id: string) => '/' + id, finalsOf: () => 0, cite: () => {}, requestExport: () => {}, themeName: (id: string) => id + ' 테마' };
const opened = (screen: ReturnType<typeof mount>) => {
	flushSync();
	return { redraw: () => { flushSync(); }, close: () => unmount(screen) };
};

// 덱 목록의 표와 카드를 문서에 띄운다. 시험 파일은 화면을 띄우는 패키지를 부를 수 없어 .client.ts 를 단다.
export const showTable = (props: { list: DeckListJson; sort: DeckSort; onsort(sort: DeckSort): void }) =>
	opened(mount(DeckTable, { target: document.body, props: { ...props, ...actions } }));
export const showGrid = (list: DeckListJson) =>
	opened(mount(DeckGrid, { target: document.body, props: { list, ...actions, thumbnailUrl: (id) => '/' + id + '.png', covered: () => 0 } }));
