import { setTimeout as sleep } from 'node:timers/promises';
import type { LiveListJson } from '../../src/slices/stage-build/index.server.ts';

/** 공유 서버의 실제 완료 판정을 기다려 기준 그림과 접근성 검사의 시작 상태를 고정한다. */
async function ready(url: string): Promise<void> {
	const signal = AbortSignal.timeout(180_000);
	for (;;) {
		const res = await fetch(url + '/decks.json', { signal });
		if (!res.ok) throw new Error('공유 서버의 덱 목록 오류 ' + res.status);
		const list: LiveListJson = await res.json();
		const states = ['demo', 'pages'].map((id) => list.decks.find((d) => d.id === id)?.bake.state);
		if (states.every((state) => state === 'ready')) return;
		if (states.some((state) => state !== 'ready' && state !== 'checking')) {
			throw new Error('공유 서버의 예제 덱 자동 굽기 실패 ' + url + ' ' + JSON.stringify(list));
		}
		await sleep(250, undefined, { signal });
	}
}

export default async function setup(): Promise<void> {
	const urls = process.env.PH_E2E_SERVERS;
	if (!urls) throw new Error('시험 서버 주소가 없다');
	await Promise.all(urls.split(',').map(ready));
}
