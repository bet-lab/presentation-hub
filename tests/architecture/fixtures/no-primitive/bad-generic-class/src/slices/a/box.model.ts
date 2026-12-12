export class Box<T> {
	constructor(private readonly value: T) {}
}
export type Count = Box<number>;
export class Items extends Box<readonly string[]> {}
export interface List { readonly amounts: Box<number>[] }
