import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import reactCompiler from 'eslint-plugin-react-compiler';
import noManualMemo from './scripts/eslint/no-manual-memo.js';
import tseslint from 'typescript-eslint';
import eslintPluginPrettier from 'eslint-plugin-prettier/recommended';
import { defineConfig, globalIgnores } from 'eslint/config';

export default defineConfig([
    globalIgnores(['dist', '.local-lidar/**']),
    {
        files: ['**/*.{ts,tsx}'],
        extends: [
            js.configs.recommended,
            tseslint.configs.recommendedTypeChecked,
            reactHooks.configs.flat.recommended,
            reactRefresh.configs.vite,
            eslintPluginPrettier,
        ],
        languageOptions: {
            ecmaVersion: 2020,
            globals: globals.browser,
            parserOptions: {
                project: ['./tsconfig.app.json', './tsconfig.node.json', './tsconfig.e2e.json'],
                tsconfigRootDir: import.meta.dirname,
            },
        },
        plugins: {
            'react-compiler': reactCompiler,
            'react-no-manual-memo': { rules: { 'no-manual-memo': noManualMemo } },
        },
        rules: {
            'react-compiler/react-compiler': 'error',
            'react-hooks/exhaustive-deps': 'off',
            '@typescript-eslint/no-explicit-any': 'error',
            'spaced-comment': ['error', 'always', { markers: ['*'] }],
            // React Compiler handles memoization automatically - flag manual usage
            'react-no-manual-memo/no-manual-memo': 'warn',
        },
    },
    {
        files: ['src/routes/**/*.tsx'],
        rules: {
            'react-refresh/only-export-components': 'off',
        },
    },
]);
