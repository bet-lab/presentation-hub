import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadMessage, progressMessage } from './catalog.wire.ts';
import { startPreview } from './preview.client.ts';

const load = loadMessage(7, { id: 'board', js: 'board.js', css: [], preview: {} }, {});
const mounted = { type: 'mounted', seq: 7, scene: 'board' };
const updated = { ...mounted, type: 'updated', revision: 1 };
const failed = { ...mounted, type: 'update-failed', revision: 1, message: '갱신 실패' };

function open() {
	const frame = document.createElement('iframe');
	document.body.append(frame);
	const target = frame.contentWindow;
	if (!target) throw new Error('플레이어 창이 없다');
	const send = vi.spyOn(target, 'postMessage');
	const report = vi.fn();
	const preview = startPreview(frame, load, report);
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
			expect(report.mock.calls).toEqual([[0, null], [0.6, null]]);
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
		expect(report.mock.calls).toEqual([[0, null], [0, failed.message], [0.5, null]]);
	});
});
