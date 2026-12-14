export const lazy = import.meta.glob('../../slices/**/*.server.ts');
export const eager = import.meta.glob(['/src/slices/*/index*.ts', '!/src/slices/b/**'], { eager: true });
export const pages = import.meta.glob('./*.svelte', { base: '../../routes' });
