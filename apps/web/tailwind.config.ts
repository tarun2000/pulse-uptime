import type { Config } from "tailwindcss";

const c = (v: string) => `rgb(var(--${v}) / <alpha-value>)`;

export default {
  darkMode: "class",
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}", "./lib/**/*.{ts,tsx}", "./hooks/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        canvas: c("canvas"),
        raised: c("raised"),
        sunken: c("sunken"),
        line: c("line"),
        "line-strong": c("line-strong"),
        fg: c("fg"),
        muted: c("muted"),
        faint: c("faint"),
        accent: c("accent"),
        "accent-fg": c("accent-fg"),
        up: c("up"),
        down: c("down"),
        warn: c("warn"),
        idle: c("idle"),
      },
      fontFamily: {
        sans: ["var(--font-geist-sans)", "ui-sans-serif", "system-ui"],
        mono: ["var(--font-geist-mono)", "ui-monospace", "Menlo", "monospace"],
      },
      fontSize: {
        "2xs": ["11px", "16px"],
        xs: ["12px", "16px"],
        sm: ["13px", "20px"],
        base: ["14px", "22px"],
        md: ["16px", "24px"],
        lg: ["20px", "28px"],
        xl: ["28px", "34px"],
        "2xl": ["44px", "48px"],
        "3xl": ["64px", "64px"],
      },
      borderRadius: { DEFAULT: "6px", sm: "4px", md: "6px", lg: "8px" },
      keyframes: {
        ping: { "75%, 100%": { transform: "scale(2.4)", opacity: "0" } },
        shimmer: { "100%": { transform: "translateX(100%)" } },
        "tick-in": { from: { transform: "scaleY(0.2)", opacity: "0" }, to: { transform: "scaleY(1)", opacity: "1" } },
        "fade-in": { from: { opacity: "0" }, to: { opacity: "1" } },
      },
      animation: {
        ping: "ping 1.8s cubic-bezier(0,0,0.2,1) infinite",
        shimmer: "shimmer 1.4s infinite",
        "tick-in": "tick-in 300ms ease-out",
        "fade-in": "fade-in 400ms ease-out",
      },
    },
  },
  plugins: [],
} satisfies Config;
