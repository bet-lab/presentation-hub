const pattern = './*.ts';
export const dynamic = import.meta.glob(pattern);
export const mixed = import.meta.glob(['./*.ts', pattern]);
export const template = import.meta.glob(`./${pattern}`);
