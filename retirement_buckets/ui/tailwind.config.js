import colors from 'tailwindcss/colors'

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
        canvas: '#FAF9F6',
        surface: '#FFFFFF',
        subtle: '#F2F0EB',
        ink: '#1C1917',
        muted: '#57534E',
        pine: '#0F766E',
        amber: {
          ...colors.amber,
          DEFAULT: '#B45309',
        },
        up: '#047857',
        down: '#BE123C',
      },
    },
  },
  plugins: [],
}
