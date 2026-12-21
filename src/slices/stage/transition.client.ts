/** 한 이동의 두 기준 그림을 기다린다. 실제 앵커는 그때 한 번만 얻고, 그 뒤에는 굽힌 전환 진행도만 바꾼다. */
import type { AnchorName, Fraction } from './deck.values.ts';
import { errorMessage, type TransitionJson } from './message.wire.ts';
import { composeMorph, type MorphComposition } from './morph.client.ts';
import { SETTLE_TIMEOUT_MS, type Readiness } from './ready.client.ts';
import { SettleCancelled, SettleFailed, SettleTimedOut } from './ready.model.ts';
import type { Segment } from './segment-screen.client.ts';

/** 준비 중에는 이 이동의 재생 틱만 멈춘다. 장면과 문서의 준비에 쓰는 프레임은 그대로 돈다. */
export type AnchorTransition = {
	waiting(): boolean;
	contains(index: number): boolean;
	painted(index: number, segment: Segment, pending: Iterable<Promise<unknown>>): void;
	failed(error: unknown, index?: number): void;
	draw(u: Fraction): void;
	fit(): void;
};

/** 이동 작업과 함께 끝나는 대기다. 두 장면이 공유하는 글꼴과 프레임 둘도 같은 한도 안에 들어간다. */
type Preparation = {
	job: { signal: AbortSignal; move: number };
	readiness: Readiness;
	from: number;
	to: number;
	candidates: readonly AnchorName[];
	hold(segment: Segment): void;
	label(index: number): string;
	resume(selection: Pick<TransitionJson, 'actual' | 'matched' | 'excluded' | 'reason'>): void;
};

/** 장면이 요청한 영상 탐색을 마치고 정지한 프레임을 쓴다. 취소되거나 한도를 넘긴 탐색을 계속 듣지 않는다. */
function pauseVideo(video: HTMLVideoElement, signal: AbortSignal): Promise<void> {
	if (!video.paused) video.pause();
	if (video.error !== null) return Promise.reject(new Error('영상을 읽지 못했다'));
	if (!video.seeking || signal.aborted) return Promise.resolve();
	return new Promise((resolve, reject) => {
		const done = (): void => {
			if (video.seeking && !video.error && !signal.aborted) return;
			video.removeEventListener('seeked', done);
			video.removeEventListener('error', done);
			signal.removeEventListener('abort', done);
			if (video.error) reject(new Error('영상 탐색에 실패했다'));
			else resolve();
		};
		video.addEventListener('seeked', done);
		video.addEventListener('error', done);
		signal.addEventListener('abort', done);
	});
}

/** 청크와 스타일을 받기 전부터 시간을 센다. 실패는 화면을 거두지 않고 교차로 넘기며, 취소된 이동은 아무 답도 내지 않는다. */
export function prepareAnchors(o: Preparation): AnchorTransition {
	const waiting = new AbortController();
	const references = new Map<number, Segment>();
	const gates = new Map([o.from, o.to].map((i) => [i, Promise.withResolvers<void>()]));
	let composition: MorphComposition | null = null;
	let progress: Fraction | null = null;
	/** 복제본과 원본 가림은 해당 이동의 작업 신호에만 묶인다. */
	const release = (): void => {
		waiting.abort();
		composition?.close();
		composition = null;
	};
	o.job.signal.addEventListener('abort', release, { once: true });

	/** 그리기마다 호출해도 구간마다 첫 기준 입력만 기다린다. 셋째 구간은 수집과 대기 모두에서 빠진다. */
	const painted = (index: number, segment: Segment, pending: Iterable<Promise<unknown>>): void => {
		const gate = gates.get(index);
		if (gate === undefined || references.has(index) || waiting.signal.aborted) return;
		references.set(index, segment);
		// 먼저 실패가 알려진 경우에도 이어서 온 약속의 거절을 받는다.
		void Promise.all(pending).then(async () => {
			if (waiting.signal.aborted) return;
			const videos = segment.placed.frame.target.querySelectorAll('video');
			await Promise.all([...videos].map((video) => pauseVideo(video, waiting.signal)));
		}).then(gate.resolve, gate.reject);
	};

	/** 두 장면의 실제 준비와 한도를 통과한 경우만 수집한다. 기하를 읽기 전에 마지막 CSS 움직임도 고정한다. */
	const pending = [...gates].map(([index, gate]) => ({ segment: o.label(index), promise: gate.promise }));
	void o.readiness.settle(o.job.move, pending).then((result) => {
		if (o.job.signal.aborted || result instanceof SettleCancelled) return;
		waiting.abort();
		let reason: string | null = null;
		try {
			for (const segment of references.values()) o.hold(segment);
			const leaving = references.get(o.from);
			const entering = references.get(o.to);
			if (result instanceof SettleFailed) reason = result.captureDetail.text;
			else if (result instanceof SettleTimedOut) reason = `${SETTLE_TIMEOUT_MS / 1000}초 안에 준비되지 않았다(${result.waiting.text})`;
			else if (!leaving || !entering) reason = '두 기준 화면을 얻지 못했다';
			else if (o.candidates.length === 0) reason = '공통으로 선언한 앵커가 없다';
			else {
				composition = composeMorph(leaving.placed, entering.placed, o.candidates);
				if (progress !== null) composition.draw(progress);
				if (composition.matched.length === 0) reason = '두 기준 화면에서 얻은 앵커 짝이 없다';
			}
		} catch (error) {
			release();
			reason = '모핑을 준비하지 못했다. ' + errorMessage(error);
		}
		if (o.job.signal.aborted) {
			release();
			return;
		}
		const excluded = composition?.excluded ?? o.candidates.map(({ text }) => ({ name: text, reason: reason ?? '그림을 얻지 못했다' }));
		const matched = composition?.matched ?? [];
		if (reason !== null) release();
		o.resume({ actual: reason === null ? 'morph' : 'crossfade', matched: [...matched], excluded: [...excluded], reason });
	});

	return {
		waiting: () => !waiting.signal.aborted,
		contains: (index) => gates.has(index),
		painted,
		failed: (error, index) => {
			if (index !== undefined) gates.get(index)?.reject(error);
			else for (const gate of gates.values()) gate.reject(error);
		},
		draw: (u) => {
			progress = u;
			composition?.draw(u);
		},
		fit: () => composition?.fit()
	};
}
