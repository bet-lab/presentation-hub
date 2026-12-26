import { expect, it } from 'vitest';
import { agentRequest, REQUEST_FILE } from './start-deck.client.ts';

it('부탁할 글은 고쳐 적을 자료의 위치로 시작하고, 실험 안에서는 그 실험에 만들게 한다', () => {
	expect(agentRequest(undefined).split('\n')[0]).toBe(`${REQUEST_FILE} 파일을 보고 새 실험에 덱을 만들어 줘.`);
	expect(agentRequest('forum-2026').split('\n')[0]).toBe(`${REQUEST_FILE} 파일을 보고 forum-2026 실험에 덱을 만들어 줘.`);
});
