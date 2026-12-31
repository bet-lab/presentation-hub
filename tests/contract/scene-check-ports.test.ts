// 그려 보는 검사의 포트 계약. 검사(scene-check/ports.ts)는 timeline 과 stage-build 를 import하지 않으므로 그 둘이 내고 받는 꼴을 따로
// 적는다. 배선(src/apps/cli/draw-scenes.ts)이 timeline 의 expandDeck 과 stage-build 의 captureDocument 를 그 포트로 넘긴다.
// 여기서 둘이 맞는지 본다: 펴 놓은 덱(정지 자리의 쪽 틀 값 포함)·거절·장면 메타 목록·JSON 값의 타입이 두 방향으로 대입되고,
// 함수가 포트 타입에 대입되며, 검사가 짓는 캡처 덱을 stage-build 의 캡처 문서가 받는다. 한쪽만 고치면 svelte-check 가 여기서 실패한다.
import type { InspectScreen, MeasureBody, ReadTextSizes, ScreenRequest, ScreenResult, ServeMedia as CaptureMedia } from '../../src/slices/capture/index.server.ts';
import { describe, expect, it } from 'vitest';
import { THEME_CONTRACT, THEME_CONTRACT_DEFAULTS } from '../../src/scene-kit/core.ts';
import {
	bodyInPage,
	measureBody,
	overflowsInPage,
	textSizes,
	type CaptureScreens,
	type ServeMedia,
	type CaptureDeckJson,
	type CaptureDocument,
	type ExpandDeck,
	type JsonValue as CheckJsonValue,
	type SceneMetaListJson as CheckSceneMetaListJson,
	type StopJson as CheckStopJson,
	type TimelineJson as CheckTimelineJson,
	type TimelineRejectedJson as CheckTimelineRejectedJson
} from '../../src/slices/scene-check/index.server.ts';
import { captureDocument, type SceneCheckInputJson } from '../../src/slices/stage-build/index.server.ts';
import {
	expandDeck,
	type JsonValue,
	type SceneMetaListJson,
	type StopJson,
	type TimelineJson,
	type TimelineRejectedJson
} from '../../src/slices/timeline/index.ts';

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

const sameRequest: Same<Parameters<CaptureScreens>[0], ScreenRequest> = true;
const sameResult: Same<Awaited<ReturnType<CaptureScreens>>, ScreenResult> = true;
const sameInspect: Same<typeof overflowsInPage, InspectScreen> = true;
const sameMedia: Same<ServeMedia, CaptureMedia> = true;
// 덱 검사의 배선(src/apps/cli/print-deck.ts)이 본문의 균형을 재는 두 함수를 capture 로 넘긴다
const balancePort: MeasureBody = { find: bodyInPage, measure: measureBody };
const sameClip: Same<NonNullable<ReturnType<typeof bodyInPage>>, NonNullable<ReturnType<MeasureBody['find']>>> = true;
const sameGaps: Same<Awaited<ReturnType<typeof measureBody>>, Awaited<ReturnType<MeasureBody['measure']>>> = true;
// 글의 크기를 읽는 함수와 테마의 글자 크기 이름도 같은 배선이 넘긴다
const typePort: ReadTextSizes = textSizes([...THEME_CONTRACT, ...Object.keys(THEME_CONTRACT_DEFAULTS)]);
const sameType: Same<NonNullable<ReturnType<typeof typePort.read>>, NonNullable<ReturnType<ReturnType<typeof textSizes>['read']>>> = true;
const sameTimeline: Same<CheckTimelineJson, TimelineJson> = true;
const sameStop: Same<CheckStopJson, StopJson> = true;
const samePageFrame: Same<CheckStopJson['pageFrame'], StopJson['pageFrame']> = true;
const sameRejected: Same<CheckTimelineRejectedJson, TimelineRejectedJson> = true;
const sameMetas: Same<CheckSceneMetaListJson, SceneMetaListJson> = true;
const sameJson: Same<CheckJsonValue, JsonValue> = true;
// timeline 의 함수가 검사의 포트에 대입된다(배선이 하는 넘김)
const expandPort: ExpandDeck = expandDeck;
// 세대를 묶은 stage-build 의 캡처 문서가 검사의 포트에 대입된다. 검사가 짓는 캡처 덱을 그대로 받는다
const capturePort = (generation: Pick<SceneCheckInputJson, 'generationDir' | 'manifest'>): CaptureDocument => {
	return (deck: CaptureDeckJson) => captureDocument({ ...generation, deck });
};

describe('그려 보는 검사의 포트 계약', () => {
	it('촬영 순서와 판정, 자리 실패 및 매체 응답이 capture와 양방향으로 맞는다', () => {
		expect([sameRequest, sameResult, sameInspect, sameMedia, sameClip, sameGaps, sameType]).toEqual(Array(7).fill(true));
		expect(balancePort).toEqual({ find: bodyInPage, measure: measureBody });
	});

	it('글자 크기로 읽는 테마의 이름은 단계 열셋, 역할 넷과 쪽 번호, 출처, 차트의 크기다', () => {
		expect(typePort.tokens.filter((name) => name.startsWith('--font-size-'))).toHaveLength(13);
		expect(typePort.tokens.filter((name) => !name.startsWith('--font-size-'))).toEqual([
			'--font-title-large', '--font-subtitle', '--font-body-small', '--font-number-huge',
			'--layout-page-number-font-size', '--layout-source-font-size', '--chart-tick-font-size', '--chart-label-font-size',
			'--chart-legend-font-size', '--chart-name-font-size', '--chart-value-font-size', '--chart-value-strong-font-size'
		]);
	});

	it('검사와 timeline 이 적은 펴 놓은 덱(쪽 틀 값 포함), 거절, 장면 메타 목록, JSON 값의 타입이 같고, 함수가 포트에 대입된다', () => {
		expect([sameTimeline, sameStop, samePageFrame, sameRejected, sameMetas, sameJson]).toEqual([true, true, true, true, true, true]);
		expect(expandPort).toBe(expandDeck);
		expect(typeof capturePort).toBe('function');
	});
});
