import type { Conventions } from '../conventions/schema.js';
import { profileOf } from '../profiles/profileOf.js';
import type { PlanComponent } from './schema.js';
import { applyPattern, pluralize } from './words.js';

export interface Targets {
  className: string;
  interfaceName: string | null;
  file: string;
  interfaceFile: string | null;
  namespace: string;
  /** The interface's namespace, which can differ from the class's (e.g. an Application-layer port). */
  interfaceNamespace: string | null;
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The text a class name filled into the kind's class pattern, and whether it was the plural (`{Names}`). */
function recoverStem(name: string, classPattern: string): { text: string; plural: boolean } | null {
  const source = escapeRegExp(classPattern).replace(/\\\{Names?\\\}/, '(.+)');
  const text = new RegExp(`^${source}$`).exec(name)?.[1];
  return text === undefined ? null : { text, plural: classPattern.includes('{Names}') };
}

const join = (folder: string, file: string) => (folder ? `${folder}/${file}` : file);

/** Where a new component's code goes; null for components that already exist. */
export function deriveTargets(component: PlanComponent, conventions: Conventions): Targets | null {
  if (component.origin !== 'new') return null;
  const convention = conventions.components.find((c) => c.kind === component.kind);
  if (!convention) return null;
  const profile = profileOf(conventions);
  const stem = component.stem ?? component.name;
  const fileOf = (name: string) => profile.templates.file.split('{Name}').join(name);
  const fill = (pattern: string) => applyPattern(pattern, stem);

  const className = component.name;
  const { interfacePattern, classPattern } = convention.naming;
  let interfaceName: string | null = null;
  if (interfacePattern) {
    const recovered = recoverStem(className, classPattern);
    if (recovered === null) {
      interfaceName = profile.templates.interface === null
        ? null
        : profile.templates.interface.split('{Name}').join(className);
    } else {
      // Fill from the recovered text, so a renamed class and its interface stay in agreement.
      let singular = recovered.text;
      let plural = pluralize(recovered.text);
      if (recovered.plural) {
        plural = recovered.text;
        if (component.stem !== null && pluralize(component.stem) === recovered.text) singular = component.stem;
      }
      interfaceName = interfacePattern.replace('{Names}', plural).replace('{Name}', singular);
    }
  }
  const placement = convention.placement;
  const ifacePlacement = convention.interfacePlacement ?? placement;
  return {
    className,
    interfaceName,
    file: join(fill(placement.folderPattern), fileOf(className)),
    interfaceFile: interfaceName ? join(fill(ifacePlacement.folderPattern), fileOf(interfaceName)) : null,
    namespace: fill(placement.namespacePattern),
    interfaceNamespace: interfaceName ? fill(ifacePlacement.namespacePattern) : null,
  };
}
