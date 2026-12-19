// PDF 를 찍는 포트의 계약. stage-build(pdf-command.server.ts)는 capture 를 import하지 않으므로 찍을 것과 찍은 결과의 꼴을 따로
// 적는다. 배선(src/apps/cli/print-deck.ts)이 capture 의 capturePdf 에 매체 창구를 묶어 stage-build 의 포트로 넘긴다. 여기서 둘이
// 맞는지 본다: 찍을 것은 stage-build 의 요청에서 매체를 찾을 뿌리를 뺀 것이 capture 의 입력과 같고, 결과와 엔진의 이름은 두 방향으로
// 대입된다. 한쪽만 고치면 svelte-check 가 여기서 실패한다.
import { describe, expect, it } from 'vitest';
import type { CapturePdfInputJson, CapturePdfJson, PdfEngine } from '../../src/slices/capture/index.server.ts';
import type { PdfEngineJson, PdfRequestJson, PdfResultJson } from '../../src/slices/stage-build/index.server.ts';

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

const sameInput: Same<Omit<PdfRequestJson, 'contentRoot' | 'hubRoot'>, CapturePdfInputJson> = true;
const sameResult: Same<PdfResultJson, CapturePdfJson> = true;
const sameEngine: Same<PdfEngineJson, PdfEngine> = true;

describe('PDF 를 찍는 포트의 계약', () => {
	it('stage-build 와 capture 가 적은 찍을 것, 찍은 결과, 엔진 이름의 꼴이 같다', () => {
		expect([sameInput, sameResult, sameEngine]).toEqual([true, true, true]);
	});
});
