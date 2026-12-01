// ESLint flat config for Apex Miniature (TypeScript + React Hooks)
export default [
  {
    ignores: ['dist/**', 'dev-dist/**', 'node_modules/**', 'audit/**', 'models/**', 'server.js'],
  },
  {
    files: ['src/**/*.{ts,tsx}', 'server.ts'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
    },
    rules: {
      'no-console': ['warn', { allow: ['warn', 'error'] }],
      'no-debugger': 'error',
      'prefer-const': 'warn',
      eqeqeq: ['error', 'always'],
    },
  },
];
