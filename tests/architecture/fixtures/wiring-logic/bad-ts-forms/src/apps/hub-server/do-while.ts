export const drain = (values: number[]) => {
	do values.pop();
	while (values.length > 0);
};
