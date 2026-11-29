import type { Lifetime } from '../facts/schema.js';
import type { Layer, Role } from '../layers/orderLayers.js';
import type { SliceTemplate } from '../slices/detectSlices.js';

export type Source = 'detected' | 'ai-labeled' | 'user-edited';

export interface ComponentConvention {
  kind: string;
  role: Role;
  source: Source;
  naming: { classPattern: string; interfacePattern: string | null; filePattern: string };
  placement: { project: string; folderPattern: string; namespacePattern: string };
  shape: {
    baseType: string | null;
    attributes: string[];
    constructorInjection: boolean;
    lifetime: Lifetime | null;
    asyncMethods: boolean;
  };
  registration: { file: string; callPattern: string } | null;
  /** Up to 3 repo-relative file paths. */
  examples: string[];
}

export interface Conventions {
  schemaVersion: 1;
  generatedAt: string;
  solutionPath: string;
  layers: Layer[];
  components: ComponentConvention[];
  sliceTemplate: (SliceTemplate & { source: Source }) | null;
}
