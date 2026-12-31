/** 장면 목록의 load와 테마 비교의 캡처에서, 부모가 지정한 그림이 그대로 있을 때만 물체를 찾는다. */
import type { SceneInput } from '@presentation-hub/scene-kit/core';
import { isJsonValue } from './deck-plan.wire.ts';
import { StageInput, type Load } from './load.model.ts';
import type { SceneModule } from './message.wire.ts';
import { createStageFrame, mountSceneModule, stagePlacement } from './mount.client.ts';
import type { ObjectStage } from './object.client.ts';
import type { ObjectSpot } from './object-picker.client.ts';
import { inspectReply, readInspectQuery } from './inspect.wire.ts';
import { pictureReply, readPictureQuery, type FoundObject, type ObjectQueryJson } from './object.wire.ts';
import type { Placed } from './place.client.ts';
import type { PlayerMessageEvent, PlayerOptions } from './player.client.ts';
import type { Progress } from './scene-input.values.ts';
import { Hidden } from './segment.model.ts';

/** 누른 점과 손가락 둘레는 발표와 같은 방법으로 찾고, 끌어 지정한 영역에서는 캔버스 복사본을 만들지 않는다. */
export async function objectsAt(
	objects: NonNullable<PlayerOptions['objects']>, choice: ObjectQueryJson['choice'], spot: () => ObjectSpot | null
): Promise<readonly FoundObject[]> {
	if (choice === 'area') return [];
	if (choice && objects.candidates) return objects.candidates(spot, choice === 'touch' ? 18 : undefined);
	const single = await objects.answer(spot);
	return single ? [single] : [];
}

/** 구운 문서에는 이 창구를 설치하지 않는다. 캡처는 정지 자리에 닿은 뒤에만 현재 구간을 내준다. */
export function createPictureSearch(
	{ root, win, resolver }: Pick<PlayerOptions, 'root' | 'win' | 'resolver'>,
	objects: NonNullable<PlayerOptions['objects']>,
	capture: (() => ObjectStage | null) | null
) {
	let stop: number | null = null;
	let loaded: ObjectStage | null = null;
	let version = 0;

	/** 같은 진행도나 정지 자리로 돌아와도 앞서 기다리던 물음과 복사본은 더 쓰지 않는다. */
	function clear() {
		version++;
		stop = null;
		loaded?.segment.media.abort();
		loaded = null;
	}

	/** 이미 올린 모듈과 풀어 둔 등장 번호를 그대로 쓴다. 2D 캔버스만 필요할 때 보이지 않는 틀에 한 번 더 그린다. */
	function load(load: Load, placed: Placed, module: SceneModule, first: SceneInput) {
		const { props, canvas, time, phase, mode, seed } = load.input;
		const values = props.entries;
		if (!isJsonValue(values)) return;
		const scene = load.scene.name.text;
		return (progress: Progress) => {
			const input = new StageInput(progress, time, props, phase, mode, seed, canvas);
			loaded = {
				id: scene, scene, props: values, canvas,
				segment: {
					input, placed, media: new AbortController(),
					copy: () => {
						const { theme, overlay } = placed.frame;
						const frame = createStageFrame({ root, view: win, canvas, scene: canvas, theme, overlay });
						frame.setVisibility(new Hidden());
						return {
							frame, mount: () => mountSceneModule(frame.target, module, first, resolver),
							update: async (mounted, signal) => {
								if (!signal.aborted && progress !== load.input.progress) await mounted.update({ ...first, progress: progress.value });
							}
						};
					}
				}
			};
		};
	}

	/** 답을 기다리면서 진행도나 문서가 바뀌면 빈 곳이라는 답도 보내지 않는다. */
	async function receive(event: PlayerMessageEvent) {
		if (event.origin !== win.location.origin || event.source !== win.parent) return;
		const asked = capture && objects.inspect ? readInspectQuery(event.data) : null;
		if (asked) {
			const on = stop === asked.stop ? capture?.() : null;
			// 재는 동안 테마의 값을 잠깐 바꿔 보므로 기다림 없이 한 차례에 끝낸다
			const inspection = on && asked.w === on.canvas.width && asked.h === on.canvas.height ? objects.inspect?.(on, asked.pick) : null;
			if (inspection) win.parent.postMessage(inspectReply(asked, inspection), event.origin);
			return;
		}
		const query = readPictureQuery(event.data);
		if (!query || (capture ? stop === null || query.stop !== stop : query.stop !== undefined)) return;
		const mine = version;
		const on = capture ? capture() : loaded;
		if (!on || query.w !== on.canvas.width || query.h !== on.canvas.height) return;
		const { scene, segment: { input } } = on;
		const progress = input.progress.value;
		if (query.scene !== undefined && query.scene !== scene || query.progress !== undefined && query.progress !== progress) return;
		/** 채비 뒤에 다시 부르면 그때의 배율로 맞춘다. */
		const spot = () => {
			const current = capture ? capture() : loaded;
			if (version !== mine || current?.segment !== on.segment || current.segment.input !== input) return null;
			const fit = stagePlacement(win, on.canvas);
			return fit && { on, x: fit.ox + query.x * fit.s, y: fit.oy + query.y * fit.s };
		};
		if (!spot()) return;
		const found = await objectsAt(objects, query.choice, spot);
		if (spot()) win.parent.postMessage(pictureReply(query.serial, stop, scene, progress, found[0] ?? null, found), event.origin);
	}

	/** 물체를 찾다가 그릴 수 없게 된 그림에는 답하지 않는다. */
	const listen = (event: PlayerMessageEvent) => { void receive(event).catch(() => {}); };
	win.addEventListener('message', listen);
	return {
		load, clear,
		/** 이동을 시작하면 clear가 자리를 거둔다. 도착한 자리만 다시 연다. */
		arrived(at: number) { stop = at; },
		/** 닫는 동안 끝난 조회도 답하지 않는다. */
		close() {
			win.removeEventListener('message', listen);
			clear();
		}
	};
}
