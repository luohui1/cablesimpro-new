import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
export function cn(...inputs: ClassValue[]) { return twMerge(clsx(inputs)); }
export function formatNumber(value: string | number, digits = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? new Intl.NumberFormat("zh-CN", { maximumFractionDigits: digits }).format(number) : "—";
}
export function formatQuotaUnit(value: string) {
  return ({
    request: "次",
    token: "Token",
    core_hour: "核时",
    gpu_hour: "GPU·时",
    gb_hour: "GB·时",
    gb_day: "GB·天",
  } as Record<string, string>)[value] || value;
}
export function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" }).format(date);
}