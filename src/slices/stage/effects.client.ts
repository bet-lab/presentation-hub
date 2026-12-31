// 무대가 쓰는 시계·타이머·프레임·문서 가시성·글꼴 준비. 무대는 이것들을 전역에서 부르지 않고 이 묶음으로 받는다.
// 플레이어 문서에서는 startPlayer 가 진짜 창과 문서로 만들고, 시험은 같은 모양의 가짜(객체 리터럴)를 넘겨 손으로 진행시킨다.

export type StageEffects = {
	/** 지금 시각(ms). 단조 시계다 */
	now(): number;
	/** ms 뒤에 done 을 부른다. 돌려준 함수는 아직 부르지 않은 done 을 거둔다 */
	after(ms: number, done: () => void): () => void;
	/** 다음 프레임에 done 을 부른다. 돌려준 함수는 아직 부르지 않은 done 을 거둔다. 숨은 문서에서는 부르지 않을 수 있다 */
	frame(done: () => void): () => void;
	/** 문서가 숨어 있다(뒤로 간 탭, 접힌 창) */
	hidden(): boolean;
	/** 문서의 가시성이 바뀌면 listener 를 부른다. 돌려준 함수는 듣기를 그만둔다 */
	onVisibilityChange(listener: () => void): () => void;
	/** 문서가 받는 중인 글꼴이 다 끝나면 끝난다(document.fonts.ready 에 해당) */
	fontsReady(): Promise<void>;
};

/**
 * 프레임 count 개를 지나면 done 을 부른다. 숨은 문서에는 프레임이 오지 않으므로 바로 부르고, 기다리는 사이에 숨어도 그때 부른다.
 * 돌려준 함수는 기다림을 거둔다
 */
export function afterFrames(
	effects: Pick<StageEffects, 'frame' | 'hidden' | 'onVisibilityChange'>, count: number, done: () => void
): () => void {
	let over = false;
	let cancelFrame = (): void => {};
	const stopListening = effects.onVisibilityChange(() => {
		if (effects.hidden()) finish();
	});
	const stop = (): void => {
		if (over) return;
		over = true;
		cancelFrame();
		stopListening();
	};
	function finish(): void {
		if (over) return;
		stop();
		done();
	}
	const next = (left: number): void => {
		if (left === 0 || effects.hidden()) {
			finish();
			return;
		}
		cancelFrame = effects.frame(() => {
			cancelFrame = () => {};
			next(left - 1);
		});
	};
	next(count);
	return stop;
}

/**
 * 문서의 첫 프레임 둘을 기다리는 한도(ms). 이 기다림은 장면 불러오기 안에 들어가므로 불러오기의 한도(place.client.ts 의
 * LOAD_TIMEOUT_MS)보다 짧아야 한다. 더 길면 첫 장면이 실패로 끝난다
 */
export const FIRST_FRAMES_MS = 5000;

/**
 * 문서의 프레임 둘이 지나면 끝난다. 숨은 문서에서는 바로 끝난다. 보이는데도 프레임이 오지 않는 문서(다른 출처의 페이지에 넣은 틀이 창
 * 밖에 있을 때)에서는 한도에 끝난다
 */
export function firstFrames(effects: Pick<StageEffects, 'after' | 'frame' | 'hidden' | 'onVisibilityChange'>): Promise<void> {
	const { promise, resolve } = Promise.withResolvers<void>();
	const stopFrames = afterFrames(effects, 2, resolve);
	const stopLimit = effects.after(FIRST_FRAMES_MS, resolve);
	return promise.then(() => {
		stopFrames();
		stopLimit();
	});
}

/**
 * 문서가 받는 중인 글꼴이 다 끝나면 끝난다. document.fonts.ready 와, 문서의 글꼴 목록에 남은 받는 중인 FontFace 가 모두 끝난 때
 * 가운데 먼저 오는 것이다. 테마는 한도 안에 오지 않은 글꼴의 @font-face 규칙을 떼고 그 FontFace 는 목록에서 빠지는데, Chrome 은 그
 * 받기가 끝날 때까지 document.fonts 의 status 를 loading 으로 두고 ready 를 끝내지 않는다(WebKit 은 loaded 로 바꾸고 끝낸다). 그래서
 * 목록을 직접 보고, 테마가 받지 못한 것으로 판정해 뗀 글꼴 때문에 준비됨이 멈추지 않게 한다. 목록을 보기 전에 레이아웃을 한 번 돌려
 * 그린 화면이 쓰는 글꼴의 받기를 시작하게 한다(Chrome 은 레이아웃에서 받기를 시작한다). 받는 중에 새로 받기 시작한 것도 다시 본다
 */
function documentFontsReady(doc: Document): Promise<void> {
	void doc.documentElement.getBoundingClientRect();
	const listed = (): Promise<void> => {
		const loading: Promise<unknown>[] = [];
		doc.fonts.forEach((face) => {
			if (face.status === 'loading') loading.push(face.loaded.catch(() => undefined));
		});
		return loading.length === 0 ? Promise.resolve() : Promise.all(loading).then(listed);
	};
	return Promise.race([doc.fonts.ready.then(() => undefined), listed()]);
}

/**
 * 브라우저 타이머가 받는 가장 긴 대기(ms, 2^31 − 1, 약 24.8일). 이보다 큰 값은 넘쳐서 바로(또는 엉뚱한 때) 실행된다. 덱의 자동 진행
 * 대기는 이보다 클 수 있다
 */
export const MAX_TIMER_MS = 2_147_483_647;

/** 플레이어 문서의 창과 문서로 만든 묶음. after 는 타이머의 한도를 넘는 대기를 그 한도로 낮춰 건다(바로 끝나지 않는다) */
export function documentEffects(win: Window, doc: Document): StageEffects {
	return {
		now: () => win.performance.now(),
		after: (ms, done) => {
			const id = win.setTimeout(done, Math.min(ms, MAX_TIMER_MS));
			return () => win.clearTimeout(id);
		},
		frame: (done) => {
			const id = win.requestAnimationFrame(() => done());
			return () => win.cancelAnimationFrame(id);
		},
		hidden: () => doc.visibilityState === 'hidden',
		onVisibilityChange: (listener) => {
			doc.addEventListener('visibilitychange', listener);
			return () => doc.removeEventListener('visibilitychange', listener);
		},
		fontsReady: () => documentFontsReady(doc)
	};
}

/** 전체 비교에서 부모의 기다림과 무대 안의 준비·글꼴 한도가 함께 멈추게 한다. */
export function foregroundEffects(effects: StageEffects): StageEffects {
	return {
		...effects,
		after(remaining, done) {
			let since = 0;
			let cancel: (() => void) | undefined;
			function update() {
				if (cancel) {
					cancel();
					remaining -= effects.now() - since;
					cancel = undefined;
				}
				if (effects.hidden()) return;
				since = effects.now();
				cancel = effects.after(remaining, () => {
					stop();
					done();
				});
			}
			const stop = effects.onVisibilityChange(update);
			update();
			return () => { stop(); cancel?.(); };
		}
	};
}
