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
