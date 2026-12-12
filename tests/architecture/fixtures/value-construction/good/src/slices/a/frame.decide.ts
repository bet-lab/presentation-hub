import { Framed } from './frame.model.ts';
import { Size, type Width } from './size.values.ts';

export const frame = (width: Width, height: Width) => new Framed(new Size(width, height));
