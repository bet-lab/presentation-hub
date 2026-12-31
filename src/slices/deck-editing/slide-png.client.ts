import { resolve } from '$app/paths';
import type { EditorPart } from './editor.client.ts';
import { PRESENT_FAILED } from './present-copy.client.ts';
import { WRITE_MS } from './segment-send.client.ts';

const FAILED = 'PNG를 받지 못했습니다. 연결을 확인하고 다시 시도해 주세요.';

/** 다른 파일을 만드는 동안에는 사본을 다시 보내지 않고 같은 요청으로 기다린다. */
function pause(signal: AbortSignal) {
	return new Promise<void>((done) => {
		const finish = () => {
			clearTimeout(timer);
			signal.removeEventListener('abort', finish);
			done();
		};
		const timer = setTimeout(finish, 2000);
		signal.addEventListener('abort', finish, { once: true });
	});
}

export async function slidePng({ view, actions }: EditorPart, beat: number, cancel: AbortSignal, status: (text: string) => void) {
	const { deck, segment, workspace, generation, savedTag } = view;
	if (!segment || segment.skip || view.peek) return '발표에 포함된 슬라이드를 다시 선택해 주세요.';
	const signal = AbortSignal.any([cancel, AbortSignal.timeout(WRITE_MS)]);
	const url = workspace === undefined ? resolve('/decks/[id]/export', { id: deck.id }) :
		resolve('/w/[name]/decks/[id]/export', { name: workspace, id: deck.id });
	let source: { tag: string } | { copy: string };
	try {
		if (savedTag) source = { tag: savedTag };
		else {
			status('편집본을 준비하고 있습니다.');
			const result = await actions.presentCopy(signal);
			if (!result.ok) {
				if (result.message === PRESENT_FAILED) return FAILED;
				return result.message.replace('발표를 열지 않았습니다', 'PNG를 만들지 못했습니다').replace('발표할 덱', '편집본');
			}
			source = { copy: result.copy };
		}
		const body = JSON.stringify({ format: 'png', source, generation: generation.id, segment: segment.id, beat });
		status('PNG를 만들고 있습니다.');
		for (;;) {
			signal.throwIfAborted();
			const response = await fetch(url, {
				method: 'POST', body, headers: { 'content-type': 'application/json' }, redirect: 'error', signal
			});
			if (response.status === 429) {
				status('다른 파일을 만드는 중입니다. 끝나면 자동으로 받습니다.');
				await pause(signal);
				continue;
			}
			if (!response.ok) {
				const message = response.headers.get('content-type')?.startsWith('text/plain') ? await response.text() : '';
				return message || FAILED;
			}
			const number = deck.segments.findIndex((row) => row.id === segment.id) + 1;
			const file = `${deck.id}-${number}-${beat + 1}.png`;
			if (response.headers.get('content-disposition') !== `attachment; filename="${file}"`) return FAILED;
			const blob = await response.blob();
			signal.throwIfAborted();
			const href = URL.createObjectURL(blob);
			Object.assign(document.createElement('a'), { href, download: file }).click();
			setTimeout(() => URL.revokeObjectURL(href), 60_000);
			return '';
		}
	} catch {
		return signal.aborted ? '시간이 오래 걸려 중단했습니다. 다시 받아 주세요.' : FAILED;
	}
}
