/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['DM Sans', 'Inter', '-apple-system', 'BlinkMacSystemFont', 'sans-serif'],
      },
      colors: {
        rh: {
          bg: '#000000',
          surface: '#121417',
          hover: '#1a1d21',
          border: '#26292e',
          muted: '#8c939a',
          green: '#00C805',
          red: '#FF5000',
        },
      },
    },
  },
  plugins: [],
}
