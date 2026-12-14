export type Reader = Readonly<{ read?: () => Promise<unknown> }>;
export type Saver = Record<'save', () => Promise<unknown>>;
