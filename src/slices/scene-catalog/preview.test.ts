import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadMessage, progressMessage } from './catalog.wire.ts';
import { startPreview } from './preview.client.ts';

const load = loadMessage(7, { id: 'board', js: 'board.js', css: [], preview: {} }, {});
const mounted = { type: 'mounted', seq: 7, scene: 'board' };
const updated = { ...mounted, type: 'updated', revision: 1 };
const failed = { ...mounted, type: 'update-failed', revision: 1, message: '갱신 실패' };

function open(themes: Parameters<typeof loadMessage>[2] = {}, progress = 0) {
	const frame = document.createElement('iframe');
	document.body.append(frame);
	const target = frame.contentWindow;
	if (!target) throw new Error('플레이어 창이 없다');
	const send = vi.spyOn(target, 'postMessage');
	const report = vi.fn();
	const preview = startPreview(frame, loadMessage(load.seq, { ...load.scene, preview: {} }, themes, progress), report);
	const receive = (data: unknown, source: Window = target, origin = location.origin) =>
		window.dispatchEvent(new MessageEvent('message', { data, source, origin }));
	return { preview, frame, send, receive, report };
}

afterEach(() => {
	document.body.replaceChildren();
	vi.restoreAllMocks();
});

describe('한 무대의 미리보기 연결', () => {
	it('틀과 출처·올린 번호·장면이 맞아야 올린 동안의 마지막 값을 보내고 다음 프레임까지 모은다', async () => {
		const { preview, frame, send, receive, report } = open();
		try {
			preview.seek(0.2);
			preview.seek(0.3);
			receive(mounted, window);
			receive(mounted, frame.contentWindow ?? window, 'https://other.test');
			receive({ ...mounted, seq: 6 });
			receive({ ...mounted, scene: 'other' });
			await new Promise(requestAnimationFrame);
			expect(send.mock.calls).toEqual([[load, location.origin]]);
			expect(report).not.toHaveBeenCalled();
			receive(mounted);
			receive({ ...mounted, type: 'failed', message: '이미 올렸다' });
			await new Promise(requestAnimationFrame);
			expect(send).toHaveBeenLastCalledWith(progressMessage(7, 'board', 1, 0.3), location.origin);
			preview.seek(0.4);
			receive(failed);
			preview.seek(0.6);
			await new Promise(requestAnimationFrame);
			expect(send).toHaveBeenCalledTimes(3);
			expect(send).toHaveBeenLastCalledWith(progressMessage(7, 'board', 2, 0.6), location.origin);
			receive(updated);
			receive({ ...updated, revision: 2 });
			receive({ ...failed, revision: 2 });
			expect(report.mock.calls.map(([state]) => state)).toEqual([
				{ drawn: 0, pending: false, failure: null, notice: null },
				{ drawn: 0, pending: true, failure: null, notice: null },
				{ drawn: 0, pending: true, failure: null, notice: null },
				{ drawn: 0.6, pending: false, failure: null, notice: null }
			]);
		} finally {
			preview.close();
		}
	});

	it('거절 뒤에 갱신을 계속하고, 해제하면 답과 아직 보내지 않은 진행도를 버린다', async () => {
		const { preview, send, receive, report } = open();
		receive(mounted);
		preview.seek(0.1);
		await new Promise(requestAnimationFrame);
		receive(failed);
		preview.seek(0.5);
		await new Promise(requestAnimationFrame);
		receive({ ...updated, revision: 2 });
		preview.seek(0.9);
		preview.close();
		receive({ ...failed, revision: 3 });
		await new Promise(requestAnimationFrame);
		expect(send).toHaveBeenCalledTimes(3);
		expect(report.mock.calls.map(([state]) => state)).toEqual([
			{ drawn: 0, pending: false, failure: null, notice: null },
			{ drawn: 0, pending: true, failure: null, notice: null },
			{ drawn: 0, pending: false, failure: failed.message, notice: null },
			{ drawn: 0, pending: true, failure: null, notice: null },
			{ drawn: 0.5, pending: false, failure: null, notice: null }
		]);
	});

	it.each([0, 0.85])('올리는 동안 바꾼 값을 첫 진행도 %s로 되돌리면 기다릴 갱신이 없다', async (initial) => {
		const { preview, send, receive, report } = open({}, initial);
		try {
			preview.seek(0.5);
			receive(mounted);
			preview.seek(initial);
			await new Promise(requestAnimationFrame);
			expect(send).toHaveBeenCalledTimes(1);
			expect(send.mock.calls[0]?.[0]).toMatchObject({ type: 'load', input: { progress: initial } });
			expect(report).toHaveBeenLastCalledWith(expect.objectContaining({ drawn: initial, pending: false }));
		} finally {
			preview.close();
		}
	});

	it('마지막 확인 값으로 돌아와도 새 순번의 답을 기다리고 문서가 바뀌면 답을 버린다', async () => {
		const { preview, frame, receive, report } = open();
		try {
			receive(mounted);
			preview.seek(0.9);
			await new Promise(requestAnimationFrame);
			preview.seek(0);
			await new Promise(requestAnimationFrame);
			receive(updated);
			receive(failed);
			expect(report).toHaveBeenLastCalledWith(expect.objectContaining({ drawn: 0, pending: true }));
			receive({ ...updated, revision: 2 });
			expect(report).toHaveBeenLastCalledWith(expect.objectContaining({ drawn: 0, pending: false }));
			preview.seek(0.6);
			await new Promise(requestAnimationFrame);
			frame.src = 'about:blank';
			receive({ ...updated, revision: 3 });
			expect(report).toHaveBeenLastCalledWith(expect.objectContaining({ drawn: 0, pending: true }));
		} finally {
			preview.close();
		}
	});

	it.each(['theme-unavailable', 'font-unavailable'])('%s는 그 문서와 올림 번호가 맞을 때만 남고 갱신으로 사라지지 않는다', async (type) => {
		const { preview, receive, report } = open({ default: { css: 'style.css', fonts: ['a.woff2'] } });
		const notice = { type, seq: 7, theme: 'default', fonts: ['a.woff2'] };
		try {
			receive({ ...notice, seq: 6 });
			receive({ ...notice, theme: 'other' });
			receive(notice, window);
			receive(notice);
			receive(mounted);
			const detail = type === 'theme-unavailable' ? /테마/ : /글꼴/;
			expect(report).toHaveBeenLastCalledWith(expect.objectContaining({ drawn: 0, notice: expect.stringMatching(detail) }));
			preview.seek(0.9);
			await new Promise(requestAnimationFrame);
			receive(updated);
			expect(report).toHaveBeenLastCalledWith(expect.objectContaining({ drawn: 0.9, notice: expect.stringMatching(detail) }));
		} finally {
			preview.close();
		}
	});

	it('다른 호출과 테마, 올림이 끝난 뒤의 알림은 표시하지 않는다', () => {
		const { preview, receive, report } = open({ default: { css: 'style.css', fonts: [] } });
		const notice = { type: 'theme-unavailable', seq: 7, theme: 'default' };
		receive({ ...notice, seq: 6 });
		receive({ ...notice, theme: 'other' });
		receive(notice, window);
		receive(mounted);
		receive(notice);
		preview.close();
		expect(report).toHaveBeenCalledExactlyOnceWith({ drawn: 0, pending: false, failure: null, notice: null });
	});
});
