import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));

/** Resolve workspace packages to their TypeScript sources during tests. */
export const workspaceAliases = {
  '@keel/core': `${root}packages/core/src/index.ts`,
  '@keel/adapters': `${root}packages/adapters/src/index.ts`,
};
