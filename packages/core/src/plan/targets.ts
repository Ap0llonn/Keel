import type { Conventions } from '../conventions/schema.js';
import type { PlanComponent } from './schema.js';
import { applyPattern } from './words.js';

export interface Targets {
  className: string;
  interfaceName: string | null;
  file: string;
  interfaceFile: string | null;
  namespace: string;
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The stem a class name was built from, by reverse-matching it against the kind's class pattern. */
function recoverStem(name: string, classPattern: string): string | null {
  const source = escapeRegExp(classPattern).replace(/\\\{Names?\\\}/, '(.+)');
  return new RegExp(`^${source}$`).exec(name)?.[1] ?? null;
}

const join = (folder: string, file: string) => (folder ? `${folder}/${file}` : file);

/** Where a new component's code goes; null for components that already exist. */
export function deriveTargets(component: PlanComponent, conventions: Conventions): Targets | null {
  if (component.origin !== 'new') return null;
  const convention = conventions.components.find((c) => c.kind === component.kind);
  if (!convention) return null;
  const stem = component.stem ?? component.name;
  const fill = (pattern: string) => applyPattern(pattern, stem);

  const className = component.name;
  const { interfacePattern, classPattern } = convention.naming;
  let interfaceName: string | null = null;
  if (interfacePattern) {
    const recovered = recoverStem(className, classPattern);
    interfaceName = recovered === null ? `I${className}` : interfacePattern.replace(/\{Names?\}/, recovered);
  }
  const placement = convention.placement;
  const ifacePlacement = convention.interfacePlacement ?? placement;
  return {
    className,
    interfaceName,
    file: join(fill(placement.folderPattern), `${className}.cs`),
    interfaceFile: interfaceName ? join(fill(ifacePlacement.folderPattern), `${interfaceName}.cs`) : null,
    namespace: fill(placement.namespacePattern),
  };
}
