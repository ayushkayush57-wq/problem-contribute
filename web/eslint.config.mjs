import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import hooks from 'eslint-plugin-react-hooks';

export default tseslint.config(
  { ignores: ['dist', 'playwright-report', 'test-results', 'scripts'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': hooks },
    rules: {
      ...hooks.configs.recommended.rules,
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      // The admin tables render untrusted API strings only as text; innerHTML sinks must be justified inline.
      'no-restricted-syntax': ['warn', { selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']", message: 'Only the sanitised CMS `html` field may be injected; add an eslint-disable with justification.' }],
    },
  },
);
