/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        display: ['"Plus Jakarta Sans"', '"Space Grotesk"', 'sans-serif'],
        sans: ['"DM Sans"', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'monospace'],
      },
      colors: {
        navy: {
          950: '#111312',
          900: '#111312',
          800: '#181B19',
          700: '#1F2320',
          600: '#2A2F2C',
        },
        volt: '#C6FF00',
        coral: '#FF4D2D',
      },
    },
  },
  plugins: [],
};
