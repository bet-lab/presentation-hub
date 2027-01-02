export const handoutSizes = [2, 3, 4, 6] as const;
export type HandoutJson = { paper: 'A4' | 'Letter'; perPage: typeof handoutSizes[number]; ruled: boolean };

export const defaultHandout = (): HandoutJson => ({ paper: 'A4', perPage: 3, ruled: true });

/** 내보내기 창과 인쇄가 같은 칸 수와 배치를 쓴다. 필기할 때는 오른쪽 열을 비운다. */
export function handoutGrid(slides: number, perPage: typeof handoutSizes[number], ruled: boolean) {
	const columns = ruled || perPage < 4 ? 1 : 2;
	return { sheets: Math.ceil(slides / perPage), columns, rows: perPage / columns };
}
