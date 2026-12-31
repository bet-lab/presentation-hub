// 브라우저에 실릴 수 있는 면. 입력과 시계(틱)를 받아 다음 상태와 효과를 정하는 재생의 상태 기계다. 시계를 읽지 않고, 타이머도
// 프레임도 부르지 않는다(효과를 실제로 하는 쪽은 무대다). 모두 JSON 과 원시값만 오간다.
// 무대는 상태(PlaybackJson)를 뜻 모르는 JSON 으로 들고 있다가 그대로 돌려주므로, 상태와 펴 놓은 덱은 넓은 JSON 으로 받아 스스로 읽는다.
import { keyCommand as commandOf } from './keys.decide.ts';
import { initialState, step } from './step.decide.ts';
import {
	commandJson,
	playbackJson,
	readEvent,
	readKey,
	readNow,
	readPlayback,
	readStart,
	readTimeline,
	stepJson,
	type JsonValue,
	type PlaybackEffectJson,
	type PlaybackEventJson,
	type PlaybackJson
} from './step.wire.ts';

export type {
	FlowJson,
	FrameJson,
	JsonValue,
	PlaceJson,
	PlaybackEffectJson,
	PlaybackEventJson,
	PlaybackJson,
	PlaybackStopJson
} from './step.wire.ts';

/**
 * 처음 상태. timeline 은 timeline 이 편 덱(TimelineJson)이고 정지 자리의 segment·at·dur·autoAfter 와 구간의 morphCandidates 를 읽는다. at 은 처음 서는
 * 정지 자리 번호, now 는 지금 시각(ms)이다. now 는 그 뒤에 넣을 tick 과 같은 시계의 시각이어야 한다(재생은 시계를 되돌리지
 * 않으므로, 다른 시계의 큰 값을 넣으면 그 뒤의 tick 이 모두 그 값에 묶여 이동이 끝나지 않는다). 처음 상태는 이동 번호 0 으로 at 의 기준 화면에 서 있고 효과를 내지 않는다. 무대는
 * 그 자리로 가는 seek 을 넣어 첫 프레임을 얻는다. 덱의 꼴이 틀리면 TypeError, at·now 가 맞지 않으면 RangeError 를 던진다.
 */
export function initialPlayback(timeline: JsonValue, at: number, now: number): PlaybackJson {
	const deck = readTimeline(timeline);
	return playbackJson(initialState(deck, readStart(deck, at), readNow(now)));
}

/** 사건 하나를 받아 다음 상태와 효과를 정한다. 상태나 사건의 꼴이 틀리면 TypeError 를 던진다 */
export function stepPlayback(state: JsonValue, event: PlaybackEventJson, loopMs?: number): { state: PlaybackJson; effects: PlaybackEffectJson[] } {
	return stepJson(step(readPlayback(state, loopMs), readEvent(event)));
}

/** 키(물리 키의 code)가 일으키는 사건. 되풀이되는 키와 목록 밖의 키는 null 이다. 꼴이 틀리면 TypeError 를 던진다 */
export function keyCommand(key: { code: string; repeat: boolean }): PlaybackEventJson | null {
	return commandJson(commandOf(readKey(key)));
}
