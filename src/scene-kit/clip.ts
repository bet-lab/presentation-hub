import { nextFrame } from './frame.ts';

// 장면 시각을 따라가는 영상. 영상은 소리 없이 되풀이하고, 장면 시각을 영상 길이로 접은 자리를 보인다.
//
// 장면은 두 꼴로 입력을 받는다. 다음 키로 가는 동안과 닿아 머무는 동안에는 화면 프레임마다 흐르는 시각이 오고, 건너뛴 자리에서는
// 그 자리의 기준 시각 하나가 오고 멈춘다. 시각이 흐르는 동안에는 영상을 재생하고 프레임마다 탐색하지 않는다. 장면 시각과 크게
// 어긋났을 때만 탐색한다. 몇 프레임 동안 새 입력이 오지 않으면 멈춘 자리로 보고, 영상을 세워 그 시각으로 정확히 탐색한다.
//
// 뒤 입력이 오면 앞 탐색의 기다림과 프레임 콜백을 걷는다. 지금 입력의 일이 끝났을 때 영상이 오류 상태면(첫 프레임 뒤의 탐색이나
// 디코딩이 실패한 것 포함) 거절된다. 장면이 내려가 영상을 놓았으면 거절하지 않고 끝난다. 첫 프레임을 읽었는지는 read 가 따로 알린다.

// 재생 중에 이만큼(초) 넘게 어긋나면 탐색한다
const DRIFT = 0.25;
// 앞 입력과 이만큼(초) 안에서 앞으로 간 시각이면 흐르는 시각으로 본다
const FLOW_STEP = 0.5;
// 새 입력을 기다리는 프레임 수. 그동안 오지 않으면 멈춘 자리다
const REST_FRAMES = 3;
// 탐색한 자리의 프레임인지 알 수 없을 때(알림이 없는 브라우저, 프레임 사이가 넓은 영상) 탐색이 끝난 뒤 더 지나는 화면 프레임 수
const SHOWN_FRAMES = 4;
// 탐색이 끝났는데 새 프레임의 알림이 오지 않을 때 기다리는 화면 프레임 수의 한도. Chrome 은 숨긴 영상에도 한두 프레임 안에 알리지만,
// 바쁜 기기에서는 늦는다. 화면 프레임으로 세므로 화면이 느려지면 한도도 함께 늘어난다
const SHOWN_LIMIT = 60;
// 이만큼(초) 안이면 이미 그 자리에 있다
const SAME_TIME = 0.001;
// 화면에 나온 프레임의 영상 시각이 탐색한 자리에서 이만큼(초) 안이면 그 자리의 프레임이다. 24fps 의 한 프레임(0.042초)보다 조금 넓다
const SHOWN_NEAR = 0.05;

export type Clip = {
	/**
	 * 영상의 첫 프레임을 읽으면 끝나고, 영상을 읽지 못하면 거절된다. 읽기 전에 장면이 내려가 영상을 놓은 것은 읽지 못한 것이
	 * 아니라서 거절하지 않고 끝난다
	 */
	readonly read: Promise<void>;
	/**
	 * 장면 시각 time 을 따라간다. canFlow 가 거짓이면(숨겨 올린 구간) 재생하지 않는다. 그 입력의 일이 끝났을 때 영상이 오류
	 * 상태면 거절되고, 영상을 놓았으면 거절하지 않고 끝난다. 가려 둔 영상을 처음 보일 때만 reveal 을 넘긴다.
	 * 그 자리의 프레임이 준비될 때까지 이어지는 입력은 첫 탐색을 공유하고 마지막 입력의 reveal 만 부른다.
	 */
	follow(time: number, canFlow: boolean, reveal?: () => void): Promise<void>;
	/** 영상을 놓고 기다리는 약속을 모두 끝낸다 */
	stop(): void;
};

/** 한 시각으로 건 탐색. 그 자리의 프레임이 화면에 나오면 shown 이 끝난다 */
type Landing = { readonly to: number; readonly shown: Promise<void>; drop(): void };

/** 길이 d 인 고리 위에서 두 시각의 거리 */
const apart = (a: number, b: number, d: number): number => {
	const gap = Math.abs(a - b) % d;
	return Math.min(gap, d - gap);
};

// 같은 문서에서 같은 영상을 동시에 열면 Chrome이 겹친 범위 요청 하나를 206 응답 도중 취소한다.
// 같은 주소의 첫 프레임 읽기만 차례로 시작한다. 무대가 바이트를 공유해도 요소마다 준비 결과는 따로 확인한다.
const firstFrames = new Map<string, Promise<void>>();

/** 각 요소가 제 첫 프레임과 탐색을 직접 확인한다. 장면이 내려갈 때 stop으로 대기와 재생을 끝낸다. */
export function followClip(video: HTMLVideoElement, src: string): Clip {
	// 입력마다 번호를 붙인다. 앞 입력은 제 번호가 마지막인지로 뒤 입력이 왔는지 안다
	let seq = 0;
	let last: number | null = null;
	let stopped = false;
	let endRead: (() => void) | undefined;
	let endSeek: (() => void) | undefined;
	// 프레임이 아직 화면에 나오지 않은 탐색. 입력이 바뀌어도 이어서 지켜본다. 같은 시각으로 다시 탐색하면 Chrome 이 새 프레임을 알리지
	// 않으므로, 같은 시각의 뒤 입력은 이 탐색을 이어받는다
	let landing: Landing | undefined;
	let opening: Promise<void> | undefined;

	const loaded = new Promise<void>((resolve) => {
		const done = (): void => {
			video.removeEventListener('loadeddata', done);
			video.removeEventListener('error', done);
			endRead = undefined;
			resolve();
		};
		if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) return resolve();
		endRead = done;
		video.addEventListener('loadeddata', done);
		video.addEventListener('error', done);
	});
	// 메타데이터만 읽는 요소는 재생 전까지 첫 프레임이 오지 않을 수 있다.
	if (video.preload !== 'auto' || !endRead) {
		video.src = src;
	} else {
		const earlier = firstFrames.get(src);
		// 무대가 이 주소를 조건부 매체로 보고 다른 영상 요소를 따로 열지 않도록 알린다.
		if (earlier) video.dataset.phQueuedSrc = src;
		// 대기 중에 stop으로 내 읽기가 끝나도 뒤 요소는 내 앞 순서가 끝날 때까지 기다린다.
		const turn = earlier ? earlier.then(() => {
			if (!stopped) {
				// 앞 요소가 읽는 동안 무대가 고른 공유 주소를 바로 연결한다.
				const selected = video.dataset.phQueuedSrc ?? src;
				delete video.dataset.phQueuedSrc;
				video.src = selected;
			}
			return loaded;
		}) : loaded;
		if (!earlier) video.src = src;
		firstFrames.set(src, turn);
		void turn.then(() => {
			if (firstFrames.get(src) === turn) firstFrames.delete(src);
		});
	}

	// stop 은 stopped 를 먼저 세우고 기다리던 일을 끝내므로, 놓은 영상은 여기서 읽지 못한 것으로 세지 않는다
	const read = loaded.then(() => {
		if (!stopped && video.error !== null) throw new Error('영상을 읽지 못했다', { cause: video.error });
	});
	// 이 약속을 아무도 받지 않아도 처리되지 않은 거절로 새지 않게 한다. 받는 쪽에는 그대로 거절된다
	read.catch(() => {});

	const length = (): number | null =>
		Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null;

	const usable = (): boolean => !stopped && video.error === null;

	// 영상을 t 로 탐색하고, 탐색이 끝난 뒤 그 자리의 프레임이 화면에 나오면 끝난다. 프레임이 나오기 전에 끝내면 앞 프레임이 남은 화면을
	// 준비됐다고 알리게 되므로 프레임의 알림을 기다린다. 알림으로 가릴 수 없을 때만 화면 프레임을 세어 끝낸다
	const land = (t: number): Landing => {
		const notified = typeof video.requestVideoFrameCallback === 'function';
		let over = false;
		let shown = false;
		let seeked = false;
		// 탐색을 건 뒤에 t 에서 먼 프레임이 나왔다. 프레임 사이가 넓은 영상에서는 이것이 t 의 프레임이다
		let other = false;
		let issued = 0;
		let count = 0;
		let handle: number | null = null;
		let finish: (cause?: Error) => void = () => {};
		const failed = (): void => finish(new Error('영상을 읽지 못했다', { cause: video.error }));
		const finishAfter = async (n: number): Promise<void> => {
			const mine = (count += 1);
			for (let left = n; left > 0; left--) {
				// 숨은 문서에서는 프레임이 화면에 나오지 않아 알림도 오지 않는다. 타이머도 드물게 돌므로 한도까지 기다리지 않는다
				if (document.visibilityState === 'hidden') left = Math.min(left, SHOWN_FRAMES);
				await nextFrame();
				if (over || mine !== count) return;
			}
			finish();
		};
		// 앞 탐색이 남긴 seeked 는 seeking 이 참인 채로 온다. 마지막 탐색의 seeked 를 기다린다
		const onSeeked = (): void => {
			if (seeked || video.seeking) return;
			seeked = true;
			if (shown) return finish();
			void finishAfter(other || !notified ? SHOWN_FRAMES : SHOWN_LIMIT);
		};
		const watchFrame = (): void => {
			handle = video.requestVideoFrameCallback((_now, meta) => {
				handle = null;
				if (over) return;
				// 막 읽었거나 재생하다 세웠거나 앞 탐색이 남긴 프레임은 늦게 알려도 화면에 넘긴 때가 이 탐색보다 앞선다. 세지 않는다
				if (meta.presentationTime < issued) return watchFrame();
				// 고리 위의 거리로 견주지 않는다: 끝 가까운 자리를 찾을 때 0 초 가까운 앞 프레임을 그 자리로 받게 된다
				if (Math.abs(meta.mediaTime - t) <= SHOWN_NEAR) {
					shown = true;
					if (seeked) finish();
					return;
				}
				other = true;
				if (seeked) void finishAfter(SHOWN_FRAMES);
				watchFrame();
			});
		};
		const done = new Promise<void>((resolve, reject) => {
			finish = (cause) => {
				if (over) return;
				over = true;
				video.removeEventListener('seeked', onSeeked);
				video.removeEventListener('error', failed);
				if (handle !== null) video.cancelVideoFrameCallback(handle);
				if (landing === own) landing = undefined;
				if (cause) reject(cause);
				else resolve();
			};
		});
		// 기다리던 입력이 바뀐 뒤의 실패는 받는 쪽이 없다. 뒤 입력이 영상의 오류 상태로 다시 거절된다
		done.catch(() => {});
		const own: Landing = { to: t, shown: done, drop: () => finish() };
		landing = own;
		video.addEventListener('seeked', onSeeked);
		video.addEventListener('error', failed);
		try {
			issued = performance.now();
			video.currentTime = t;
			// 콜백은 탐색을 건 뒤에 건다
			if (!over && notified) watchFrame();
		} catch (cause) {
			finish(new Error('영상의 시각을 맞추지 못했다', { cause }));
		}
		return own;
	};

	// 영상을 세우고 t 의 프레임이 화면에 나오면 끝난다. 뒤 입력이 오면 기다림만 끝나고 탐색은 이어진다
	const rest = async (t: number): Promise<void> => {
		video.pause();
		const there = Math.abs(video.currentTime - t) <= SAME_TIME;
		if (landing === undefined && !video.seeking && there) return nextFrame();
		// 이 모듈 밖에서 영상의 시각을 옮겼으면 앞 탐색은 t 의 프레임을 내지 못한다
		if (landing !== undefined && (landing.to !== t || !there)) landing.drop();
		const { shown } = landing ?? land(t);
		const replaced = new Promise<void>((resolve) => {
			endSeek = resolve;
		});
		await Promise.race([shown, replaced]);
	};

	const settle = async (time: number, me: number): Promise<void> => {
		await loaded;
		// 기다리는 사이에 뒤 입력이 왔으면 이 입력의 일은 없다
		for (let i = 0; i < REST_FRAMES; i++) {
			if (me !== seq || !usable()) return;
			await nextFrame();
		}
		const d = length();
		if (me !== seq || !usable() || d === null) return;
		await rest(((time % d) + d) % d);
	};

	return {
		read,
		async follow(time, canFlow, reveal) {
			seq += 1;
			const me = seq;
			const flowing = canFlow && last !== null && time > last && time - last < FLOW_STEP;
			last = time;
			const continuing = reveal !== undefined && flowing && opening !== undefined;
			if (!continuing) {
				endSeek?.();
				opening = undefined;
			}
			try {
				// 첫 표시에는 재생 중의 오차 허용을 적용하지 않는다. 숨겨 둔 0초 프레임이
				// 목표에 가까워도 노출하지 않고, 다음 틱이 와도 진행 중인 탐색을 다시 걸지 않는다.
				if (reveal) {
					await read;
					if (me !== seq || stopped) return;
					if (video.error !== null) throw new Error('영상을 읽지 못했다', { cause: video.error });
					const duration = length();
					if (duration === null) throw new Error('영상의 길이를 알 수 없다');
					opening ??= rest(((time % duration) + duration) % duration);
					await opening;
					if (me !== seq) return;
					opening = undefined;
					if (video.error !== null) throw new Error('영상을 읽지 못했다', { cause: video.error });
					reveal();
					if (!continuing) return;
				}
				const d = length();
				if (flowing && usable() && d !== null) {
					landing?.drop();
					const target = ((time % d) + d) % d;
					if (!video.seeking && apart(video.currentTime, target, d) > DRIFT) video.currentTime = target;
					if (video.paused) video.play().catch(() => {});
				} else {
					video.pause();
				}
				await settle(time, me);
				if (me === seq && video.error !== null) throw new Error('영상을 읽지 못했다', { cause: video.error });
			} catch (cause) {
				if (me !== seq) return;
				opening = undefined;
				video.pause();
				throw cause;
			}
		},
		stop() {
			stopped = true;
			seq += 1;
			endRead?.();
			endSeek?.();
			landing?.drop();
			video.pause();
			delete video.dataset.phQueuedSrc;
			video.removeAttribute('src');
			video.load();
		}
	};
}
