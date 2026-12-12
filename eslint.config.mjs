import { defineConfig } from "eslint/config";
import tseslint from "typescript-eslint";
import { importX, createNodeResolver } from "eslint-plugin-import-x";
import prettierConfig from "eslint-config-prettier";
import prettier from "eslint-plugin-prettier";

const extensions = [".ts", ".cts", ".mts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"];

export default defineConfig([
    {
        files: ["**/*.{ts,tsx,js,jsx}"],

        extends: [tseslint.configs.recommended, prettierConfig],

        plugins: {
            "import-x": importX,
            prettier,
        },

        languageOptions: {
            parser: tseslint.parser,
            ecmaVersion: "latest",
            sourceType: "module",

            parserOptions: {
                project: "./tsconfig.eslint.json",
            },
        },

        settings: {
            "import-x/extensions": extensions,
            "import-x/external-module-folders": ["node_modules", "node_modules/@types"],
            "import-x/parsers": { "@typescript-eslint/parser": [".ts", ".cts", ".mts", ".tsx"] },
            "import-x/resolver-next": [createNodeResolver({ extensions })],
        },

        rules: {
            // Ported from eslint-config-airbnb-typescript/base (18.0.0), which was the
            // only airbnb layer in effect — airbnb-base itself was never extended.
            "@typescript-eslint/naming-convention": [
                "error",
                { selector: "variable", format: ["camelCase", "PascalCase", "UPPER_CASE"] },
                { selector: "function", format: ["camelCase", "PascalCase"] },
                { selector: "typeLike", format: ["PascalCase"] },
            ],
            "@typescript-eslint/default-param-last": "error",
            "@typescript-eslint/dot-notation": ["error", { allowKeywords: true }],
            "@typescript-eslint/no-dupe-class-members": "error",
            "@typescript-eslint/no-empty-function": [
                "error",
                { allow: ["arrowFunctions", "functions", "methods"] },
            ],
            "@typescript-eslint/no-implied-eval": "error",
            "@typescript-eslint/no-loop-func": "error",
            "@typescript-eslint/no-redeclare": "error",
            "@typescript-eslint/no-shadow": "error",
            "@typescript-eslint/only-throw-error": "error", // successor of no-throw-literal
            "@typescript-eslint/no-unused-expressions": [
                "error",
                { allowShortCircuit: false, allowTernary: false, allowTaggedTemplates: false },
            ],
            "@typescript-eslint/no-unused-vars": [
                "error",
                { vars: "all", args: "after-used", ignoreRestSiblings: true },
            ],
            "@typescript-eslint/no-use-before-define": [
                "error",
                { functions: true, classes: true, variables: true },
            ],
            "@typescript-eslint/no-useless-constructor": "error",
            "@typescript-eslint/return-await": ["error", "in-try-catch"],
            "no-loss-of-precision": "error", // ts-eslint 8 dropped its extension rule
            "lines-between-class-members": ["error", "always", { exceptAfterSingleLine: false }],
            "import-x/extensions": [
                "error",
                "ignorePackages",
                { js: "never", mjs: "never", jsx: "never", ts: "never", tsx: "never" },
            ],
            "import-x/no-extraneous-dependencies": [
                "error",
                {
                    devDependencies: [
                        "test/**",
                        "tests/**",
                        "spec/**",
                        "**/__tests__/**",
                        "**/__mocks__/**",
                        "**/*{.,_}{test,spec}.{js,jsx,ts,tsx}",
                        "**/jest.config.{js,ts}",
                        "**/jest.setup.{js,ts}",
                        "**/webpack.config.{js,ts}",
                        "**/webpack.config.*.{js,ts}",
                    ],
                    optionalDependencies: false,
                },
            ],

            // Repo-local choices. no-require-imports replaces the v7 no-var-requires
            // that was switched off here.
            "@typescript-eslint/no-require-imports": "off",
            "arrow-body-style": ["error", "as-needed"],
        },
    },
]);
