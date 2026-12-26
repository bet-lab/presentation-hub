import { flushSync, mount, unmount } from 'svelte';
import DeckTable from './DeckTable.svelte';
import type { DeckSort } from './list-view.values.ts';
import type { DeckListJson } from './list.wire.ts';

// 덱 목록의 표를 문서에 띄운다. deck-table.test.ts 만 부른다. 시험 파일은 화면을 띄우는 패키지를 부를 수 없어 .client.ts 를 단다.
export function showTable(props: { list: DeckListJson; sort: DeckSort; onsort(sort: DeckSort): void }) {
	const table = mount(DeckTable, { target: document.body, props: { ...props, presentUrl: (id: string) => '/' + id, finalsOf: () => 0 } });
	flushSync();
	return { redraw: () => { flushSync(); }, close: () => unmount(table) };
}
