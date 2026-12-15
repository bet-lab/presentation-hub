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
	/** 문서가 받는 중인 글꼴이 다 끝나면 끝난다(document.fonts.ready) */
	fontsReady(): Promise<void>;
};

/** 플레이어 문서의 창과 문서로 만든 묶음 */
export function documentEffects(win: Window, doc: Document): StageEffects {
	return {
		now: () => win.performance.now(),
		after: (ms, done) => {
			const id = win.setTimeout(done, ms);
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
		fontsReady: () => doc.fonts.ready.then(() => undefined)
	};
}
