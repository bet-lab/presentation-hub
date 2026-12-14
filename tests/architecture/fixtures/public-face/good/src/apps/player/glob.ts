export const pages = import.meta.glob('../../slices/a/*.svelte');
export const indexes = import.meta.glob(['/src/slices/*/index*.ts', '!/src/**/*.server.ts']);
