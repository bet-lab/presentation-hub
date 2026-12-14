export const drain = (values: number[]) => {
	while (values.length > 0) values.pop();
};
