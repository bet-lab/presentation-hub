export type Validate = (path: string) => Promise<{ ok: boolean; errors: unknown[] }>;
export type MakeRunner = () => { run: () => void };
