import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

/** Join class names and resolve Tailwind conflicts (later classes win). */
export const cn = (...inputs) => twMerge(clsx(inputs));
