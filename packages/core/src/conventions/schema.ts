import type { Lifetime } from '../facts/schema.js';
import type { ResolvedProfile } from '../profiles/resolve.js';
import type { Layer, Role } from '../layers/orderLayers.js';
import type { SliceTemplate } from '../slices/detectSlices.js';

export type Source = 'detected' | 'ai-labeled' | 'user-edited';

export interface Placement {
  project: string;
  folderPattern: string;
  namespacePattern: string;
}

export interface ComponentConvention {
  kind: string;
  role: Role;
  source: Source;
  naming: { classPattern: string; interfacePattern: string | null; filePattern: string };
  placement: Placement;
  /** Where the paired interfaces live (often another project in Clean Architecture). */
  interfacePlacement: Placement | null;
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
  /** Absent in files written before language profiles; read as C#. */
  language?: string;
  profile?: ResolvedProfile;
  layers: Layer[];
  components: ComponentConvention[];
  sliceTemplate: (SliceTemplate & { source: Source }) | null;
  /** Manual map columns, keyed by type id or type name; owned by the user, kept on re-analysis. */
  columns?: Record<string, Record<string, string>> | Record<string, string>;
  /** The chosen architecture style; `detected` is refreshed on re-analysis, `user-edited` is kept. */
  architecture?: { style: string; source: 'detected' | 'user-edited' };
}
