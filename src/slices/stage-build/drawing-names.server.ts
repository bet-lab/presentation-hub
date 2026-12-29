/** 그리는 코드의 이름. 세대가 바뀌어도 코드가 같으면 같아서, 새 세대에서 그림이 달라졌을 장면만 가릴 때 쓴다. */
import { generationSummary, type GenerationsJson } from './generation.wire.ts';

/** 장면과 테마의 현재 입력과 일치하고 서명이 있는 세대만 저장할 그림을 확인하는 데 쓴다. */
export function settledDrawingNames(current: GenerationsJson & { settled: boolean }) {
	return current.settled && current.generation?.manifest.signatures ? drawingNames(current) : null;
}

/**
 * scenes 는 목록에 보이는 장면마다의 이름이고, 미리보기의 내용까지 본다. of 는 그 테마로 그리는 장면의 이름이다. 매체의 파생본처럼 여기 없는
 * 것도 그림을 바꿀 수 있어, 그림을 다시 써도 되는지는 이것이 아니라 썸네일의 서명(thumbnailSource)으로 정한다.
 * beatDur는 이어진 구간에서 앞 장면의 박자 길이를 생략했을 때만 읽는다. 빠진 장면은 null이다.
 */
export function drawingNames(current: GenerationsJson) {
	const { manifest, codes = manifest?.signatures } = current.generation ?? {};
	const [scenes, themes] = [new Map(codes?.scenes), new Map(manifest?.signatures?.themes)];
	const of = (scene: string, theme: string) => [codes?.player, scenes.get(scene), themes.get(theme)].join(' ');
	return {
		scenes: generationSummary(current).scenes.map((id) => ({ id, name: JSON.stringify([of(id, 'default'), manifest?.scenes[id]?.preview]) })),
		of,
		beatDur: (scene: string) => {
			const duration = manifest?.scenes[scene]?.meta.beatDur;
			return typeof duration === 'number' ? duration : null;
		}
	};
}
