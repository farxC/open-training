import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

/** shadcn's `cn`: join class names and let the last conflicting utility win. */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
