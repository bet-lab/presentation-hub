// 그림 여러 장의 놓임. 그림이 가장 크게 보이는 한 줄의 장 수를 고른다.

/** 그림을 놓을 자리(논리 캔버스 px). gap 은 이웃 그림의 사이, caption 은 한 줄마다 그림 아래에 두는 설명의 몫이다 */
export type Room = { readonly width: number; readonly height: number; readonly gap: number; readonly caption: number };

/** 한 줄에 columns 장씩 놓을 때 비율을 지키며 칸에 드는 그림들의 넓이 합 */
function areaOf(ratios: readonly number[], columns: number, room: Room): number {
	const rows = Math.ceil(ratios.length / columns);
	const width = (room.width - (columns - 1) * room.gap) / columns;
	const height = Math.max(0, (room.height - (rows - 1) * room.gap) / rows - room.caption);
	return ratios.reduce((sum, ratio) => {
		const drawn = Math.min(width, height * ratio);
		return sum + (drawn * drawn) / ratio;
	}, 0);
}

/** 한 줄에 놓을 장 수. 넉 장까지는 마지막 줄이 비지 않는 수만 보고, 넓이가 같으면 한 줄에 많이 놓는 쪽을 고른다 */
export function columnsFor(ratios: readonly number[], room: Room): number {
	const count = ratios.length;
	let best = Math.max(1, count);
	for (let columns = best - 1; columns >= 1; columns--) {
		if (count <= 4 && count % columns !== 0) continue;
		if (areaOf(ratios, columns, room) > areaOf(ratios, best, room) + 1) best = columns;
	}
	return best;
}
