const width = 65;
const center = Math.floor(width / 2);

/** 경계 밖은 0이다. 32세대까지 한 칸에서 시작한 무늬는 경계 밖으로 번지지 않는다. */
export function elementary(rule: number) {
	const first = Array.from({ length: width }, (_, i) => Number(i === center));
	const rows = [first];
	for (let step = 0; step < center; step++) {
		const previous = rows[step];
		rows.push(previous.map((middle, i) => {
			const index = 4 * (previous[i - 1] ?? 0) + 2 * middle + (previous[i + 1] ?? 0);
			return (rule >> index) & 1;
		}));
	}
	return rows;
}

/** 고정 좌표계에서 작은 글라이더가 4세대마다 오른쪽 아래로 한 칸 옮겨 간다. */
export function lifeFrames() {
	const start = new Set(['7,3', '8,4', '6,5', '7,5', '8,5']);
	const frames = [start];
	for (let step = 0; step < 8; step++) {
		const previous = frames[step];
		const current = new Set<string>();
		for (let y = 0; y < 10; y++) {
			for (let x = 0; x < 20; x++) {
				let neighbors = 0;
				for (let dy = -1; dy <= 1; dy++) {
					for (let dx = -1; dx <= 1; dx++) {
						if ((dx || dy) && previous.has(`${x + dx},${y + dy}`)) neighbors++;
					}
				}
				const cell = `${x},${y}`;
				if (neighbors === 3 || (neighbors === 2 && previous.has(cell))) current.add(cell);
			}
		}
		frames.push(current);
	}
	return frames;
}
