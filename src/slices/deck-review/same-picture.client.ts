/** 멈춘 화면이 같은지를 화소로 가린다. 작은 그림은 손실 없는 PNG라 같은 화면이면 거의 같은 바이트다. */
export type Pixels = { width: number; height: number; data: Uint8ClampedArray };

/** 허브가 같은 덱을 다시 그렸을 때 받아들이는 차이와 같다. 이보다 다르면 접지 않고 보인다. */
const CHANNEL = 4;
const COUNT = 128;

export function samePixels(a: Pixels, b: Pixels): boolean {
	if (a.width !== b.width || a.height !== b.height) return false;
	let changed = 0;
	for (let at = 0; at < a.data.length; at += 4) {
		let most = 0;
		for (let channel = at; channel < at + 4; channel++) most = Math.max(most, Math.abs(a.data[channel] - b.data[channel]));
		if (most > CHANNEL || (most && ++changed > COUNT)) return false;
	}
	return true;
}

async function decoded(blob: Blob): Promise<Pixels> {
	const image = await createImageBitmap(blob);
	const { width, height } = image;
	const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
	if (!context) throw new Error('그림의 화소를 읽을 수 없다');
	context.drawImage(image, 0, 0);
	image.close();
	return { width, height, data: context.getImageData(0, 0, width, height).data };
}

export async function samePicture(a: Blob, b: Blob, decode = decoded): Promise<boolean> {
	if (a.size === b.size) {
		const [one, two] = (await Promise.all([a.arrayBuffer(), b.arrayBuffer()])).map((buffer) => new Uint8Array(buffer));
		if (one.every((byte, index) => byte === two[index])) return true;
	}
	const [one, two] = await Promise.all([decode(a), decode(b)]);
	return samePixels(one, two);
}

/** 처음 다른 멈춤점이다. 그림을 받지 못해 견주지 못했으면 같다고 하지 않는다. */
export async function firstDifference(count: number, same: (stop: number) => Promise<boolean | null>): Promise<number | 'same' | 'unknown'> {
	for (let stop = 0; stop < count; stop++) {
		const answer = await same(stop);
		if (answer === null) return 'unknown';
		if (!answer) return stop;
	}
	return 'same';
}
