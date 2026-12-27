import type { GenerationName } from './boot.values.ts';
import type { MediaHash } from './canvas.values.ts';
import type { DeckMessage } from './deck.model.ts';
import type { Fraction } from './deck.values.ts';
import type { BeatIndex, PreviewDocument, SegmentName } from './preview.values.ts';
import type { LoadSeq, Progress } from './scene-input.values.ts';

/** 연결할 때마다 플레이어가 새 문서 표식을 발급한다. */
export class PreviewConnect {
	declare private readonly nominal: void;
	constructor(readonly seq: LoadSeq, readonly generation: GenerationName) {}
}

export class PreviewClose {
	declare private readonly nominal: void;
	constructor(readonly seq: LoadSeq, readonly document: PreviewDocument) {}
}

/** 덱이 쓰지만 아직 저장하지 않은 파일 하나 */
export class UnsavedFile {
	declare private readonly nominal: void;
	constructor(readonly media: MediaHash, readonly file: Blob) {}
}

/** 한 구간의 멈춤점, 구간의 진행도 또는 들어오는 전환의 몫을 그린다. */
export class PreviewRequest {
	declare private readonly nominal: void;
	constructor(
		readonly seq: LoadSeq,
		readonly generation: GenerationName,
		readonly document: PreviewDocument,
		readonly load: LoadSeq,
		readonly segment: SegmentName,
		readonly position: BeatIndex | Progress | Fraction,
		readonly input: DeckMessage | null,
		readonly files: readonly UnsavedFile[] = []
	) {}
}

/** 앞 구간의 마지막 화면에서 넘어와 도착할 때까지 */
export class EntryOnly {
	declare private readonly nominal: void;
}

/** 앞 구간의 마지막 화면에서 넘어와 마지막 멈춤점까지 */
export class FromPrevious {
	declare private readonly nominal: void;
}

/** 한 구간을 발표처럼 이어서 보인다. part 가 진행도면 거기서 마지막 멈춤점까지다. 다음 그림(PreviewRequest)이 오면 그만둔다. */
export class PreviewPlay {
	declare private readonly nominal: void;
	constructor(
		readonly seq: LoadSeq,
		readonly generation: GenerationName,
		readonly document: PreviewDocument,
		readonly load: LoadSeq,
		readonly segment: SegmentName,
		readonly part: Progress | FromPrevious | EntryOnly
	) {}
}
