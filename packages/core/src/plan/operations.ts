import type { ArchitectureMap } from '../map/buildMap.js';
import { OTHER_ROW } from '../map/buildMap.js';
import type { Conventions } from '../conventions/schema.js';
import { profileOf } from '../profiles/profileOf.js';
import { CSHARP_PROFILE, type Profile } from '../profiles/schema.js';
import type { NamedType } from './schema.js';

export type CrudOp = 'get' | 'list' | 'create' | 'update' | 'delete';
export const CRUD_OPS: CrudOp[] = ['get', 'list', 'create', 'update', 'delete'];

export interface OperationSignature { name: string; params: NamedType[]; returnType: string }
export type OperationNaming = Record<string, Partial<Record<CrudOp, OperationSignature & { sourceStem: string }>>>;

const LIST = /^(GetAll|List|Search|FindAll)$/;
const GET = /^(Get|Find|Read|Fetch)(ById)?$/;
const CREATE = /^(Create|Add|Insert|Post)$/;
const UPDATE = /^(Update|Edit|Put|Patch)$/;
const DELETE = /^(Delete|Remove)$/;

export function classifyOperation(methodName: string, paramCount: number, profile: Profile = CSHARP_PROFILE): CrudOp | null {
  const suffix = profile.templates.async?.suffix ?? '';
  const name = suffix !== '' && methodName.endsWith(suffix) ? methodName.slice(0, -suffix.length) : methodName;
  if (LIST.test(name)) return 'list';
  if (GET.test(name)) return paramCount === 1 ? 'get' : paramCount === 0 ? 'list' : null;
  if (CREATE.test(name)) return 'create';
  if (UPDATE.test(name)) return 'update';
  if (DELETE.test(name)) return 'delete';
  return null;
}

/** Per kind and op, the most frequent existing method name (ties alphabetical) with its first signature. */
export function inferOperationNaming(map: ArchitectureMap, conventions: Conventions): OperationNaming {
  const profile = profileOf(conventions);
  type Sig = OperationSignature & { sourceStem: string };
  const tally = new Map<string, Map<string, { count: number; sig: Sig }>>();
  for (const node of map.nodes) {
    if (!node.kind || node.row === OTHER_ROW) continue;
    for (const method of node.methods) {
      const op = classifyOperation(method.name, method.parameters.length, profile);
      if (!op) continue;
      const key = `${node.kind}\0${op}`;
      const names = tally.get(key) ?? new Map();
      tally.set(key, names);
      const entry = names.get(method.name);
      if (entry) entry.count++;
      else {
        names.set(method.name, {
          count: 1,
          sig: {
            name: method.name,
            params: method.parameters.map((p) => ({ name: p.name, type: p.type })),
            returnType: method.returnType,
            sourceStem: node.row,
          },
        });
      }
    }
  }
  const naming: OperationNaming = {};
  for (const [key, names] of tally) {
    const [kind, op] = key.split('\0') as [string, CrudOp];
    const best = [...names.entries()].sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]))[0]![1];
    (naming[kind] ??= {})[op] = best.sig;
  }
  return naming;
}
