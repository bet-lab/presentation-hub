import { InvalidValue } from './scene-input.values.ts';

/** 같은 창의 재연결과 문서 교체를 구분하는 표식이다. */
export class PreviewDocument {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: unknown): PreviewDocument | InvalidValue {
		return typeof raw === 'string' && /^[0-9a-f]{32}$/.test(raw) ? new PreviewDocument(raw) : new InvalidValue();
	}
}

/** 순서를 바꿔도 유지하는 구간 id. 펴 놓은 덱에 실제로 있는지는 그릴 때 확인한다. */
export class SegmentName {
	declare private readonly nominal: void;
	private constructor(readonly text: string) {}

	static parse(raw: unknown): SegmentName | InvalidValue {
		return typeof raw === 'string' && raw.length > 0 ? new SegmentName(raw) : new InvalidValue();
	}
}

/** 구간 안에서 센 멈춤점 번호. 0은 도착이다. */
export class BeatIndex {
	declare private readonly nominal: void;
	private constructor(readonly value: number) {}

	static parse(raw: unknown): BeatIndex | InvalidValue {
		return typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0 ? new BeatIndex(raw) : new InvalidValue();
	}
}
