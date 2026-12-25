// 구간 원본은 판독한 열쇠를 그대로 간직한다. 바꾼 열쇠만 덧씌운 뒤 온 덱을 공통 판독기로 다시 본다.
import { InvalidValue, type PartName, type SegmentId } from './deck-id.values.ts';
import type { Adjustments } from './overlay.values.ts';
import type { Canvas, Position, Progress, ProgressRange } from './progress.values.ts';
import type { Props } from './props.values.ts';

export class Slot {
	declare private readonly nominal: void;
	private constructor(readonly index: number) {}

	static parse(value: unknown): Slot | InvalidValue {
		return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? new Slot(value) : new InvalidValue();
	}
}

/** 입력의 null은 선택 열쇠를 지운다. 생략한 열쇠와 props·전환 안의 null은 건드리지 않는다. */
export class Fields {
	declare private readonly nominal: void;
	constructor(readonly data: Readonly<Record<string, unknown>>) {}

	with(change: Fields): Fields {
		const next = { ...this.data };
		for (const [key, value] of Object.entries(change.data)) {
			if (value === null) delete next[key];
			else if (value !== undefined) next[key] = value;
		}
		return new Fields(next);
	}

	withSegments(rows: readonly Fields[]): Fields {
		return new Fields({ ...this.data, segments: rows.map((row) => row.data) });
	}

	withProps(props: Props): Fields {
		return this.with(new Fields({ props: props.json }));
	}

	/** 덧씌운 값이 없으면 열쇠도 두지 않는다 */
	withAdjust({ items }: Adjustments): Fields {
		return this.with(new Fields({ adjust: items.length > 0 ? items : null }));
	}

	/** 덱의 비율 */
	onCanvas(canvas: Canvas): Fields {
		return this.with(new Fields({ canvas: { w: canvas.width, h: canvas.height } }));
	}

	/** 덱과 다른 비율로 만든 구간. 덱의 비율로 다시 그리면 fit 을 적는다 */
	madeOn(canvas: Canvas, redraw: boolean): Fields {
		return this.with(new Fields({ canvas: { w: canvas.width, h: canvas.height, ...(redraw ? { fit: 'redraw' } : {}) } }));
	}

	/** 덱의 비율로 만든 구간 */
	madeOnDeck(): Fields {
		return this.with(new Fields({ canvas: null }));
	}

	/** 버전마다 바꾼다. 적힌 차례의 번호를 함께 준다 */
	eachTake(change: (take: Fields, index: number) => Fields): Fields {
		const takes = this.data['takes'];
		if (!Array.isArray(takes)) return this;
		return this.with(new Fields({ takes: takes.map((take, index) => change(new Fields(take), index).data) }));
	}

	/** 다른 자리에 놓을 사본. 쓰는 모습만 옮기고 버전은 뗀다 */
	asCopy(id: SegmentId, part: PartName | null): Fields {
		return this.with(new Fields({ id: id.text, part: part?.text ?? null, takes: null }));
	}

	unlinked(): Fields {
		return this.with(new Fields({ part: null }));
	}

	/** 경계의 멈춤점과 그 노트·자동 넘김은 앞에 한 번만 둔다. 뒤의 진입 전환은 따로 고른다. */
	split(range: ProgressRange, at: Progress, boundary: Position, next: SegmentId, part: PartName): readonly [Fields, Fields] {
		const beats = this.data['beats'];
		if (!Array.isArray(beats)) throw new Error('이미 읽은 구간에 멈춤점 배열이 없다');
		const before = beats.slice(0, boundary.index + 1);
		const after = beats.slice(before.length);
		return [
			this.with(new Fields({ range: [range.start.value, at.value], beats: before, part: part.text })),
			this.with(new Fields({ range: [at.value, range.end.value], beats: after, part: part.text, id: next.text, enter: null }))
		];
	}
}
