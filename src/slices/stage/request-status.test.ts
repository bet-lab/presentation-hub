import { describe, expect, it } from 'vitest';
import { statusLine } from './request-status.client.ts';
import type { SentJson } from './slide-request.wire.ts';

// 상태 줄이 무엇을 먼저 말하는지. 화면에서 이어지는 흐름은 request-desk-follow.test.ts 가 본다.

const row = (slide: number, status: SentJson['status'], more: Partial<SentJson> = {}): SentJson =>
	({ spot: { slide, segment: `s${slide}` }, id: `r${slide}`, status, reply: null, muted: false, ...more });
const quiet = { held: [], sending: [], sent: [], fresh: false, nobody: false, copied: null, seen: 's1' };
const line = (o: Partial<Parameters<typeof statusLine>[0]>): [string, readonly string[]] | null => {
	const said = statusLine({ ...quiet, ...o });
	return said && [said.text, said.acts];
};

describe('요청의 상태 줄', () => {
	it('알릴 것이 없으면 아무것도 보이지 않는다', () => {
		expect(line({})).toBeNull();
		expect(line({ sent: [row(1, 'open', { muted: true })] })).toBeNull();
	});

	it('사람이 할 일이 있는 것부터 말한다', () => {
		const sent = [row(1, 'done'), row(2, 'open'), row(3, 'open')];
		const held = [{ draft: { spot: { slide: 4, segment: 's4' }, text: '글', marks: [] }, problem: '남기지 못했습니다' }];
		expect(line({ held, sent, fresh: true, nobody: true })).toEqual(['남기지 못했습니다', ['rewrite', 'hide']]);
		expect(line({ sent, fresh: true, nobody: true })).toEqual(['요청을 기다리는 에이전트가 없습니다', ['copy', 'dismiss']]);
		expect(line({ sent, fresh: true })).toEqual(['1번 슬라이드 수정됨 · 남은 요청 2개', ['renew', 'dismiss']]);
		expect(line({ sent })).toEqual(['1번 슬라이드 답변 · 남은 요청 2개', ['dismiss']]);
		expect(line({ sent: [row(1, 'doing'), row(2, 'open')] })).toEqual(['1번 슬라이드 고치는 중 · 남은 요청 1개', ['dismiss']]);
	});

	it('클립보드에 담았는지에 따라 다음 할 일을 말한다', () => {
		const waiting = { sent: [row(1, 'open')], nobody: true };
		expect(line({ ...waiting, copied: true })?.[0]).toBe('복사했습니다');
		expect(line({ ...waiting, copied: false })).toEqual(['클립보드에 담지 못했습니다', ['copy', 'dismiss']]);
	});

	it('여러 슬라이드는 번호를 겹치지 않게 모으고, 넷부터는 줄여 부른다', () => {
		const done = (...slides: number[]): SentJson[] => slides.map((slide) => row(slide, 'done'));
		expect(line({ sent: done(12, 3, 12), fresh: true, seen: 's3' })).toEqual(['3번, 12번 슬라이드 수정됨', ['renew', 'go', 'dismiss']]);
		expect(line({ sent: done(5, 4, 9, 2), fresh: true })?.[0]).toBe('2번 외 3개 슬라이드 수정됨');
	});
});
