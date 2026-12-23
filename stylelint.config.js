/** @type {import("stylelint").Config} */
export default {
    extends: ["stylelint-config-recommended"],
    ignoreFiles: ["src/styles/legacy/tooltipster.css"],
    rules: {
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
