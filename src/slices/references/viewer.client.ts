/** 크게 보기의 배율. 1은 그림의 원래 크기이고, 처음에는 창에 맞춘다. */
export type Size = { width: number; height: number };

const steps = [0.25, 0.5, 1, 1.5, 2, 3, 4];

/** 그림 전체가 들어가는 가장 큰 배율. 작은 그림은 원래 크기보다 커진다. */
export function fitScale(image: Size, frame: Size) {
	if (!image.width || !image.height || !frame.width || !frame.height) return 1;
	return Math.min(frame.width / image.width, frame.height / image.height);
}

/** 창에 맞춘 배율보다 작아지면 그림이 줄기만 하므로 거기서 멈춘다. */
export function nextScale(scale: number, fit: number, up: boolean) {
	const wider = steps.filter((step) => step > fit * 1.02);
	return (up ? wider.find((step) => step > scale * 1.001) : wider.findLast((step) => step < scale * 0.999)) ?? (up ? scale : fit);
}

/** 그림을 눌러 키울 때의 배율. 원래 크기까지는 키우고, 이미 그보다 크게 맞췄으면 두 배로 한다. */
export const enlarged = (fit: number) => Math.max(1, fit * 2);

/** 배율을 바꿔도 누른 자리의 그림이 그대로 있게 하는 스크롤 값. 창보다 작은 그림은 가운데에 놓인다. */
export function keepPoint({ at, scroll, frame, before, after }: Record<'at' | 'scroll' | 'frame' | 'before' | 'after', number>) {
	const inside = (at + scroll - Math.max(0, (frame - before) / 2)) / before;
	return Math.max(0, Math.min(1, inside) * after + Math.max(0, (frame - after) / 2) - at);
}
