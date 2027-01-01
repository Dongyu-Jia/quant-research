/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        paper: '#FAF9F5',
        ink: '#12233E',
        mint: '#0E9F6E',
        yuzu: '#F59E0B',
        stamp: '#E11D48',
      },
      fontFamily: {
        sans: ['"PingFang SC"', '"Hiragino Sans GB"', '"Noto Sans SC"', 'system-ui', '-apple-system', 'sans-serif'],
      },
      boxShadow: {
        passport: '0 14px 36px -12px rgba(18, 35, 62, 0.16), 0 2px 6px rgba(18, 35, 62, 0.06)',
        card: '0 4px 16px -4px rgba(18, 35, 62, 0.08)',
      },
    },
  },
  plugins: [],
}
