export class Box<T> {
	constructor(private readonly value: T) {}
}
export type Toggle = Box<boolean>;
export interface State<T extends 'open' | 'closed'> { readonly mode: T }
export type Pending<T extends { status: unknown }> = T;
