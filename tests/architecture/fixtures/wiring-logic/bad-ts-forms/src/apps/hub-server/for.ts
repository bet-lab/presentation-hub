export const count = (values: number[]) => {
	let total = 0;
	for (let i = 0; i < values.length; i += 1) total += 1;
	return total;
};
