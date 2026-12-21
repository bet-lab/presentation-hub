/** timeline의 자리별 구간과 서버가 보존하는 판정 JSON의 계약. 설치된 브라우저가 없어도 취소와 종료를 확인한다. */
import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { createBakeVerifier, type BakeVerifier } from '../../src/slices/capture/index.server.ts';
import { expandDeck, type SegmentPlanJson, type TimelineJson } from '../../src/slices/timeline/index.ts';

/** 서버가 검증기로 넘기는 형식과 받는 기록을 독립적으로 고정한다. */
type Input = {
	url: string; htmlPath: string; zipPath: string; diagnosticsDir: string;
	canvas: { w: number; h: number }; segmentIds: SegmentPlanJson['id'][];
};
type Version = { engine: 'chromium' | 'webkit'; browser: string; comparator: string };
type Check = {
	format: 'hub' | 'inline' | 'folder'; stop: number; segmentId: string;
	phase: 'repaint' | 'compare'; pixels: number; channel: number;
};
type Failure = {
	format: Check['format']; stop: number | null; segmentId: string | null;
	phase: Check['phase'] | 'archive' | 'open' | 'count' | 'ready' | 'request' | 'media' | 'font' | 'capture';
	message: string; pixels: number | null; channel: number | null; evidence: string | null;
};
type Stored = { version: Version; ok: boolean; checks: Check[]; failures: Failure[] };
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

const accepted: Same<Input, Parameters<BakeVerifier['compare']>[0]> = true;
const recorded: Same<Stored, Awaited<ReturnType<BakeVerifier['compare']>>> = true;
const versioned: Same<Version, Awaited<ReturnType<BakeVerifier['version']>>> = true;

/** 초 단위 기준 시각이 같은 여러 자리도 펼친 차례대로 각각 보낸다. */
function input(timeline: TimelineJson): Input {
	return {
		url: 'http://127.0.0.1/decks/nine-stops/capture', htmlPath: '/deck.html', zipPath: '/deck.zip', diagnosticsDir: '/diagnostics',
		canvas: timeline.canvas, segmentIds: timeline.stops.map(({ segment }) => {
			const plan = timeline.segments[segment];
			if (!plan) throw new Error('구간 없는 정지 자리');
			return plan.id;
		})
	};
}

it('시각이 같은 자리도 각각 구간 id를 받고 취소·종료된 검증은 판정을 내지 않는다', async () => {
	expect([accepted, recorded, versioned]).toEqual([true, true, true]);
	const deck = await readFile(new URL('./decks/accept/nine-stops.json', import.meta.url), 'utf8');
	const scenes = await readFile(new URL('./decks/scenes.json', import.meta.url), 'utf8');
	const timeline = expandDeck(JSON.parse(deck), JSON.parse(scenes));
	if (!('stops' in timeline)) throw new Error('계약 덱이 거절됐다');
	const req = input(timeline);
	expect(req.segmentIds).toEqual(['river-a', 'river-a', 'river-a', 'river-a', 'quote', 'rain', 'river-b', 'river-b', 'river-b']);
	const verifier = createBakeVerifier('webkit');
	const reason = new Error('덱 변경');
	await expect(verifier.compare(req, AbortSignal.abort(reason))).rejects.toBe(reason);
	await verifier.close();
	await verifier.close();
	await expect(verifier.compare(req)).rejects.toMatchObject({ name: 'AbortError' });
	await expect(verifier.version()).rejects.toMatchObject({ name: 'AbortError' });
});
