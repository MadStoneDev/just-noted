// ESLint (flat config): Next's recommended rules for the website, TypeScript
// and React hooks rules for the packages and the app. `npm run lint` must pass
// (errors fail it). Rules this codebase deliberately doesn't follow are turned
// off below, each with its reason; the rest are errors.
import { FlatCompat } from "@eslint/eslintrc";

const compat = new FlatCompat({ baseDirectory: import.meta.dirname });

const config = [
  {
    ignores: [
      ".next/**",
      "**/node_modules/**",
      "apps/mobile/android/**",
      "apps/mobile/ios/**",
      "apps/mobile/.expo/**",
      "apps/mobile/build/**",
      "**/*.generated.*",
      "packages/editor-web/dist/**",
      "playwright-report/**",
      "test-results/**",
      "public/**",
      "supabase/**",
      "next-env.d.ts",
      "database.types.ts",
      "**/database.types.ts",
    ],
  },
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  {
    settings: { next: { rootDir: "." } },
    rules: {
      // Supabase rows and JSON payloads are cast with `as any` at the edges on purpose.
      "@typescript-eslint/no-explicit-any": "off",
      // A destructuring with some values reassigned stays a single `let`.
      "prefer-const": ["error", { destructuring: "all" }],
      // Unused values are allowed when prefixed with _ (destructuring to drop a key).
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrors: "none", ignoreRestSiblings: true }],
      // Apostrophes and quotes in JSX text render correctly; the copy uses them freely.
      "react/no-unescaped-entities": "off",
      // Some links are full page loads on purpose (error recovery, signed-out
      // flows, static pages): shown as warnings, not failures.
      "@next/next/no-html-link-for-pages": "warn",
    },
  },
  {
    // CommonJS files run by Node or Expo (app.config.js, metro.config.js, config plugins).
    files: ["**/*.js", "**/*.cjs"],
    rules: { "@typescript-eslint/no-require-imports": "off" },
  },
  {
    // Playwright fixtures call their own `use`, which isn't React's.
    files: ["e2e/**"],
    rules: { "react-hooks/rules-of-hooks": "off" },
  },
  {
    // React Native's <Image> has no alt: accessibilityLabel / accessible instead.
    files: ["apps/mobile/**"],
    rules: { "jsx-a11y/alt-text": "off" },
  },
];

export default config;
