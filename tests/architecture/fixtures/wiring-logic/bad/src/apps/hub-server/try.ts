export const safe = (run: () => void) => {
	try {
		run();
	} finally {
		run();
	}
};
