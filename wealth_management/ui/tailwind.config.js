/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', '-apple-system', 'BlinkMacSystemFont', '"PingFang SC"', '"Noto Sans SC"', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      colors: {
        canvas: '#F6F8FA',
        surface: '#FFFFFF',
        subtle: '#EEF2F6',
        ink: '#0F172A',
        muted: '#475569',
        brand: '#1D4ED8',
        kelly: '#B45309',
        up: '#047857',
        down: '#BE123C',
      },
    },
  },
  plugins: [],
}
