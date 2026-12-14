export class Size<T extends number> {
	constructor(private readonly raw: T) {}
}
export interface Row<T extends ReadonlyArray<string>> { readonly items: T }
export type Label<T extends number> = T;
