import { isAbsolute } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { BakePairJson, BakePairRequestJson } from '../../src/slices/bake/index.server.ts';
import type { BakeSelectionJson } from '../../src/slices/media/index.server.ts';
import { readAutoBakeRequest, readAutoBakeResult } from '../../src/slices/stage-build/auto-bake.wire.ts';
import type { AutoBakeResultJson, BakedDeckDataJson, BakePorts } from '../../src/slices/stage-build/index.server.ts';

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Sent = Parameters<BakePorts['bakePair']>[1];
type Received = Omit<BakePairRequestJson, 'data' | 'inlineVideo'> & { data: BakedDeckDataJson };
const input: Same<Sent, Received> = true;
const output: Same<Awaited<ReturnType<BakePorts['bakePair']>>, BakePairJson> = true;
const selection: Same<Awaited<ReturnType<BakePorts['selectMedia']>>, BakeSelectionJson> = true;
const listed: Same<Pick<Extract<AutoBakeResultJson, { ok: true }>, 'media' | 'aliases'>, BakeSelectionJson> = true;

const hash = '1'.repeat(64);
const reply: AutoBakeResultJson = {
	ok: true, id: 'demo', title: '제목', theme: 'default', generationId: '0123456789abcdef',
	media: [{ ref: `media:${hash}`, pixels: false }], aliases: { [hash]: hash },
	segmentIds: ['a', 'b'], stopSegmentIds: ['a', 'a', 'b'], canvas: { w: 1280, h: 800 },
	hasPlaceholder: false, deckHash: hash, mediaHash: hash, htmlHash: hash, zipHash: hash
};

describe('자동 굽기의 포트와 자식 프로세스의 JSON', () => {
	it('매체 선택과 두 형식의 요청·파일 목록이 양쪽 슬라이스에서 맞는다', () => {
		expect([input, output, selection, listed]).toEqual([true, true, true, true]);
	});

	it('작업 폴더는 절대 경로이고 출력 파일 이름을 따로 받지 않는다', () => {
		const req = { hubRoot: '/hub', contentRoot: '/content', cacheDir: '/cache', stagingDir: '/data/stage', id: 'demo' };
		expect(readAutoBakeRequest(req, isAbsolute)).toEqual(req);
		for (const patch of [{ stagingDir: 'tmp' }, { cacheDir: '' }, { hubRoot: '/bad\0' }, { id: 1 }, { out: '/extra' }]) {
			expect(readAutoBakeRequest({ ...req, ...patch }, isAbsolute)).toBeNull();
		}
	});

	it('다른 덱, 깨진 해시와 매체 표, 자리 순서가 맞지 않는 답을 거절한다', () => {
		expect(readAutoBakeResult(reply, 'demo')).toEqual(reply);
		expect(readAutoBakeResult({ ...reply, htmlHash: null }, 'demo')).toEqual({ ...reply, htmlHash: null });
		for (const patch of [
			{ id: 'other' }, { generationId: 'old' }, { deckHash: '' }, { zipHash: null }, { htmlHash: 'ab' },
			{ aliases: {} }, { aliases: { [hash]: '2'.repeat(64) } }, { media: [...reply.media, ...reply.media] },
			{ segmentIds: ['a', 'a'] }, { stopSegmentIds: ['b', 'a'] }, { stopSegmentIds: ['a', 'b', 'a'] },
			{ stopSegmentIds: [] }, { hasPlaceholder: 0 }, { canvas: { w: 1280, h: 900 } }
		]) expect(readAutoBakeResult({ ...reply, ...patch }, 'demo')).toBeNull();
		for (const reason of ['failed', 'busy', 'aborted']) {
			const failure = { ok: false, reason, message: '설명' };
			expect(readAutoBakeResult(failure, 'demo')).toEqual(failure);
		}
		expect(readAutoBakeResult({ ok: false, message: '경합' }, 'demo')).toBeNull();
	});
});
