import type { SceneInput } from './contract.ts';

/**
 * 매체를 읽는 약속(그림의 `decode()`, 영상의 첫 프레임)을 장면의 준비 약속으로 바꾼다.
 *
 * 읽었으면 `true` 로 끝난다. 읽지 못했으면 방식에 따라 갈린다. `capture` 에서는 거절된다. 장면이 이 약속을 준비로 넘기면
 * 캡처 창구의 `ready()` 가 실패로 끝나, 빈 그림이 든 화면이 캡처나 PDF 로 남지 않는다. `present` 와 `edit` 에서는
 * 거절하지 않고 `false` 로 끝난다. 발표 중에 그 구간이 거둬져 화면이 비지 않게, 장면이 매체 자리에 자리 표시를 그린다.
 *
 * `loading` 이 끝나기 전에는 끝나지 않는다. 거절의 까닭은 `cause` 에 싣는다.
 */
export function mediaReady(loading: Promise<unknown>, mode: SceneInput['mode']): Promise<boolean> {
	return loading.then(
		() => true,
		(cause: unknown) => {
			if (mode === 'capture') throw new Error('매체를 읽지 못했다', { cause });
			return false;
		}
	);
}
