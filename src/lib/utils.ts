import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

/** shadcn/ui's standard helper: merge conditional classes without Tailwind's own utilities colliding. */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
