const channels = (color: string): number[] => [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16));

/** 쪽을 덮은 칠. sure는 그리기 명령만으로 색을 모두 셈했다는 뜻이다. */
export type Cover = { color: string; alpha: number; sure: boolean };

/** 아래 칠 위에 다른 칠을 얹은 결과. 불투명한 칠은 아래를 모두 가린다. */
export function laid(below: Cover, above: Cover): Cover {
	const through = below.alpha * (1 - above.alpha), alpha = above.alpha + through;
	const under = channels(below.color);
	const color = channels(above.color).map((over, i) =>
		Math.round(alpha ? (over * above.alpha + (under[i] ?? 0) * through) / alpha : over).toString(16).padStart(2, '0'));
	return { color: '#' + color.join(''), alpha, sure: above.sure && (below.sure || above.alpha >= 1) };
}

/** 그린 쪽의 픽셀. 빨강·초록·파랑·불투명도 차례다. */
type Drawing = { width: number; height: number; data: ArrayLike<number> };

/**
 * 그리기 명령에서 셈한 바탕색을 그린 쪽에서 확인한다. 둘레의 10%를 넘게 보이거나, 테두리를 두른 쪽처럼 안쪽에서 넓이의 10%를 넘게
 * 보이면 셈한 색이 맞다. 셈하지 않은 면이 있으면(sure가 거짓) 안쪽의 같은 색은 카드일 수 있어 넓이의 절반을 넘어야 한다.
 * 보이지 않으면 둘레의 절반을 넘는 색이 바탕이고, 사진이나 그라데이션이 덮어 그런 색도 없으면 셈한 색을 둔다.
 */
export function seenBackground({ color, sure }: Cover, { width, height, data }: Drawing): string {
	const [red = 0, green = 0, blue = 0] = channels(color);
	const edges = new Map<number, number>();
	let area = 0, edge = 0, around = 0;
	for (let y = 0, i = 0; y < height; y++) {
		for (let x = 0; x < width; x++, i += 4) {
			const r = data[i] ?? 0, g = data[i + 1] ?? 0, b = data[i + 2] ?? 0;
			// 반투명한 면을 여러 번 얹은 색은 얹을 때마다 반올림해 채널마다 조금 다르다.
			const same = Math.abs(r - red) <= 4 && Math.abs(g - green) <= 4 && Math.abs(b - blue) <= 4;
			if (same) area++;
			if (x > 0 && y > 0 && x < width - 1 && y < height - 1) continue;
			around++;
			if (same) edge++;
			const key = r * 65536 + g * 256 + b;
			edges.set(key, (edges.get(key) ?? 0) + 1);
		}
	}
	if (edge * 10 > around || area * (sure ? 10 : 2) > width * height) return color;
	const [common] = [...edges].reduce((most, next) => next[1] > most[1] ? next : most, [0, 0]);
	const near = (key: number) => [16, 8, 0].every((shift) => Math.abs((key >> shift & 255) - (common >> shift & 255)) <= 8);
	const share = [...edges].reduce((sum, [key, count]) => near(key) ? sum + count : sum, 0);
	return share * 2 > around ? '#' + common.toString(16).padStart(6, '0') : color;
}
