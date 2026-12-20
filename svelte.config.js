// Passed explicitly to svelte-check and the type check's tsc. Otherwise TypeScript 7's Svelte content mapper
// resolves vite.config.ts, which runs build:conditions, adding seconds to every check
export default {};
