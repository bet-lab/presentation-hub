import { env } from '$env/dynamic/public';

export const mode = (): string | undefined => env.PUBLIC_MODE;
