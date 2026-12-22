import { mediaReady, mediaUrl, type Mount, type SceneInput } from '@presentation-hub/scene-kit';

type Props = { asset: string; usage: string };

// 선언한 주소를 장면과 이웃이 같이 쓴다. 내릴 때는 장면이 소유한 읽기와 요소만 놓는다.
export const mount: Mount<Props> = (root, input) => {
	const doc = root.ownerDocument;
	const { usage, asset } = input.props;
	root.dataset.usage = usage;
	const canvas = doc.createElement('canvas');
	root.append(canvas);
	let element: HTMLVideoElement | HTMLImageElement | undefined;
	let address: string | undefined;
	let finish: (() => void) | undefined;
	let start: (() => void) | undefined;
	const dispose = (): void => {
		finish?.();
		if (!element) return;
		element.onerror = element.onload = null;
		element.removeAttribute('src');
		if (element instanceof HTMLVideoElement) {
			element.onloadeddata = null;
			element.pause();
			element.load();
		}
		element.remove();
		element = undefined;
	};
	const paint = (state: SceneInput<Props>): Promise<void> | undefined => {
		const wasIdle = root.dataset.phase === 'idle';
		root.dataset.phase = state.phase;
		if ((usage === 'later-image' || usage === 'later-play') && state.phase === 'idle') {
			dispose();
			return;
		}
		if (element) {
			if (usage === 'stable') {
				const next = mediaUrl(asset);
				if (next !== address) element.src = address = next;
			}
			if (wasIdle && state.phase === 'active') start?.();
			return;
		}
		const loading = new Promise<void>((resolve, reject) => {
			finish = resolve;
			if (usage === 'image' || usage === 'later-image') {
				const image = element = doc.createElement('img');
				image.onload = () => { void image.decode().then(resolve, reject); };
				image.onerror = () => reject(new Error('그림을 읽지 못했다'));
				image.src = mediaUrl(asset);
				root.append(image);
				return;
			}
			const video = element = doc.createElement('video');
			video.preload = usage === 'metadata' ? 'metadata' : 'auto';
			video.muted = true;
			video.loop = true;
			video.playsInline = true;
			// WebKit은 Blob 영상의 loadeddata 때 캔버스로 복사할 픽셀이 아직 없을 수 있다.
			const frame = new Promise<void>((shown) => video.requestVideoFrameCallback(() => shown()));
			video.onloadeddata = () => {
				if (usage === 'late-append') root.append(video);
				void frame.then(() => {
					if (element !== video) return;
					canvas.getContext('2d')!.drawImage(video, 0, 0, canvas.width, canvas.height);
					canvas.dataset.drawn = 'yes';
					resolve();
				}).catch(reject);
			};
			video.onerror = () => reject(video.error);
			if (usage === 'detached-play') Object.assign(canvas, { clip: video });
			else if (usage !== 'late-append' && usage !== 'detached') root.append(video);
			address = mediaUrl(asset);
			video.src = address;
			const play = (): void => {
				canvas.dataset.calls = String(Number(canvas.dataset.calls ?? 0) + 1);
				video.playbackRate = 0.75;
				void video.play().then(
					() => { canvas.dataset.play = 'ok'; },
					(error: Error) => { canvas.dataset.play = error.name; }
				);
			};
			if (usage === 'neighbor') {
				start = play;
				if (state.phase === 'active') play();
			} else if (usage === 'gesture' || usage === 'stable') {
				const button = doc.createElement('button');
				button.textContent = '재생';
				button.onclick = play;
				root.append(button);
			} else if (state.phase !== 'idle' && ['play', 'later-play', 'metadata', 'detached-play'].includes(usage)) play();
		});
		return mediaReady(loading, state.mode).then(() => {});
	};
	return { ready: paint(input), update: paint, destroy: dispose };
};
