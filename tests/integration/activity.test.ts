import { expect, it } from 'vitest';
import { copyExampleContent } from '../helpers/build.ts';
import { startHub } from '../helpers/hub.ts';

// 자동 갱신이 묻는 주소를 빌드한 서버로 본다. 연결이 끊긴 것을 서버가 아는지는 실제 소켓에서만 확인된다.

it('열린 알림 연결과 발표 화면을 세고, 이 물음은 세지 않는다', async () => {
	const content = await copyExampleContent();
	const hub = await startHub({ content: content.root });
	try {
		const report = async () => await (await fetch(hub.url + '/activity.json')).json() as { answering: number; writing: number; watching: number; idleSeconds: number; talkSeconds: number | null };
		await expect.poll(async () => (await report()).idleSeconds, { timeout: 10_000 }).toBeGreaterThanOrEqual(1);
		expect(await report()).toMatchObject({ answering: 0, watching: 0, talkSeconds: null });

		const tab = new AbortController();
		const events = await fetch(hub.url + '/events', { signal: tab.signal });
		expect(events.headers.get('content-type')).toContain('text/event-stream');
		expect((await report()).watching).toBe(1);
		tab.abort();
		await expect.poll(async () => (await report()).watching, { timeout: 5_000 }).toBe(0);

		const talk = await fetch(hub.url + '/decks/demo/present');
		expect(talk.status, hub.output()).toBe(200);
		await talk.text();
		expect((await report()).talkSeconds).toBeLessThan(5);
		await expect.poll(async () => (await report()).answering, { timeout: 5_000 }).toBe(0);
	} finally {
		await hub.close();
		await content.cleanup();
	}
});
