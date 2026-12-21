/** 같은 크기로 해독한 두 화면의 RGBA 차이. 처음 그린 화면과 다시 그린 화면 사이에만 합성 오차를 허용한다. */
export class PixelChange {
	declare private readonly nominal: void;

	/** 같은 화소 안의 여러 차이를 한 번만 센 측정 결과다. */
	private constructor(readonly pixels: number, readonly channel: number) {}

	/** 크기를 확인한 RGBA 두 장의 차이를 센다. 빈 화면이나 다른 바이트 수는 호출 결함이다. */
	static between(left: Uint8Array, right: Uint8Array): PixelChange {
		if (!left.length || left.length % 4 || left.length !== right.length) throw new Error('RGBA 화면의 크기가 맞지 않다');
		let pixels = 0;
		let channel = 0;
		for (let i = 0; i < left.length; i += 4) {
			if (left[i] === right[i] && left[i + 1] === right[i + 1] && left[i + 2] === right[i + 2] && left[i + 3] === right[i + 3]) continue;
			pixels++;
			for (let j = i; j < i + 4; j++) channel = Math.max(channel, Math.abs((left[j] ?? 0) - (right[j] ?? 0)));
		}
		return new PixelChange(pixels, channel);
	}

	/** 허브와 완성본의 다시 그린 화면은 한 채널도 달라서는 안 된다. */
	get identical(): boolean {
		return this.pixels === 0;
	}

	/** 같은 문서를 다시 그린 전후에 두 한도를 모두 지켰는지 본다. */
	get stable(): boolean {
		return this.pixels <= 128 && this.channel <= 4;
	}
}
