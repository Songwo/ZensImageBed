"use client";
import { Sun, Moon } from "lucide-react";
import { useTheme } from "next-themes";

export function Brand() {
  return (
    <span className="brand">
      <img src="/zens.svg" width="33" height="33" alt="" />
      ZensImage
    </span>
  );
}
export function ThemeButton() {
  const { resolvedTheme, setTheme } = useTheme();
  return (
    <button
      type="button"
      className="icon"
      onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
      aria-label="切换深浅主题"
      title="切换深浅主题"
    >
      <Moon className="day" />
      <Sun className="night" />
    </button>
  );
}
