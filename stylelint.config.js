import fs from "node:fs";

/** Declares the vars set outside of stylesheets: `setProperty`, `style:--name`, and inline styles */
const scriptVars = {
    postcssPlugin: "script-vars",
    Once: (root, { Declaration }) => {
        const files = fs.globSync(["src/**/*.{ts,svelte}", "static/templates/**/*.hbs"], { cwd: import.meta.dirname });
        const names = files.flatMap((file) => {
            const content = fs.readFileSync(`${import.meta.dirname}/${file}`, { encoding: "utf-8" });
            return Array.from(content.matchAll(/(--[\w-]+)(?:["'`]|\s*[:=])/g), (m) => m[1]);
        });
        root.append([...new Set(names)].map((prop) => new Declaration({ prop, value: "" })));
    },
};

/** @type {import("stylelint").Config} */
export default {
    extends: ["stylelint-config-recommended"],
    ignoreFiles: ["src/styles/legacy/tooltipster.css"],
    // Where a var can be declared, for `no-unknown-custom-properties`
    referenceFiles: [
        "src/styles/**/*.css",
        "node_modules/@yaireo/tagify/dist/tagify.css",
        { files: ["src/**/*.svelte", "node_modules/svelecte/dist/*.svelte"], customSyntax: "postcss-html" },
        { files: "build/core-vars.css", loader: scriptVars },
    ],
    rules: {
        "no-unknown-custom-properties": true,
        // Cascade layers decide precedence, not specificity
        "no-descending-specificity": null,
        // Repeated selectors are often deliberate (e.g. grouped `:root` tokens), and merging them can have side effects
        "no-duplicate-selectors": null,
        // Icon fonts have no generic fallback
        "font-family-no-missing-generic-family-keyword": [true, { ignoreFontFamilies: [/^Font Awesome/] }],
        // Tagify's custom elements have no hyphen
        "selector-type-no-unknown": [true, { ignore: ["custom-elements"], ignoreTypes: ["tags", "tag", "x"] }],
    },
    overrides: [
        {
            files: ["**/*.svelte"],
            customSyntax: "postcss-html",
            rules: {
                "selector-pseudo-class-no-unknown": [true, { ignorePseudoClasses: ["global"] }],
            },
        },
    ],
};
