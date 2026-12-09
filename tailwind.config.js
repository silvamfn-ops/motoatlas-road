/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      screens: {
        xs: '360px',
        landscape: { raw: '(orientation: landscape)' },
        portrait: { raw: '(orientation: portrait)' },
        short: { raw: '(max-height: 620px)' },
        wide: { raw: '(min-width: 768px)' },
      },
    },
  },
  plugins: [],
};
