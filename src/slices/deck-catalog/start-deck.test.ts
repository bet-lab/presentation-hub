import { expect, it, onTestFinished, vi } from 'vitest';
import type { DeckListJson } from './list.wire.ts';
import { agentRequest, REQUEST_FILE } from './start-deck.client.ts';
import { showStartDeck } from './start-deck-harness.client.ts';

it('부탁할 글은 고쳐 적을 자료의 위치로 시작하고, 실험 안에서는 그 실험에 만들게 한다', () => {
	expect(agentRequest(undefined).split('\n')[0]).toBe(`${REQUEST_FILE} 파일을 보고 새 실험에 덱을 만들어 줘.`);
	expect(agentRequest('forum-2026').split('\n')[0]).toBe(`${REQUEST_FILE} 파일을 보고 forum-2026 실험에 덱을 만들어 줘.`);
});

it.each([true, false])('저장할 수 있을 때만(%s) 허브가 덱을 만드는 길을 켠다. 에이전트에게 맡기는 길은 늘 켜 둔다', async (writable) => {
	const list: DeckListJson = { decks: [{ id: 'book', title: '책', canvas: { w: 1280, h: 720 }, theme: 'default', segmentCount: 0, warnings: [] }], unreadable: [] };
	const blank = vi.fn();
	const shown = showStartDeck({
		list, writable, thumbnailUrl: () => '', blank, duplicate: vi.fn()
	});
	onTestFinished(shown.close);
	shown.open();
	await new Promise((resolve) => setTimeout(resolve, 0));
	const dialog = document.querySelector('[role=dialog]');
	const ways = [...(dialog?.querySelectorAll<HTMLButtonElement>('li button') ?? [])];
	expect(ways.map((way) => way.disabled)).toEqual([false, !writable, !writable]);
	expect(dialog?.textContent.includes('지금은 저장할 수 없어')).toBe(!writable);
	ways.at(-1)?.click();
	expect(blank).toHaveBeenCalledTimes(writable ? 1 : 0);
});
