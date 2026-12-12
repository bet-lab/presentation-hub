export const keys = (record: Record<string, number>) => {
	const out: string[] = [];
	for (const key in record) out.push(key);
	return out;
};
