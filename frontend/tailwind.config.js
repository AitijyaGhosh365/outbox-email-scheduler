/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
      },
      colors: {
        brand: {
          50: '#F0F9F3',
          100: '#E4F5E9',
          200: '#C6E9D1',
          300: '#9BD8AF',
          400: '#5FBE85',
          500: '#22A05A',
          600: '#188A4C',
          700: '#146F3E',
          800: '#115832',
          900: '#0E4729',
        },
        ink: {
          900: '#111827',
          700: '#374151',
          500: '#6B7280',
          400: '#9CA3AF',
        },
        line: '#E5E7EB',
      },
      boxShadow: {
        card: '0 1px 2px rgba(16, 24, 40, 0.04), 0 1px 3px rgba(16, 24, 40, 0.06)',
        pop: '0 8px 24px rgba(16, 24, 40, 0.12)',
      },
    },
  },
  plugins: [],
};
