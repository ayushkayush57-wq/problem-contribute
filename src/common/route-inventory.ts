import { INestApplication, RequestMethod } from '@nestjs/common';
import { ModulesContainer } from '@nestjs/core';
import 'reflect-metadata';
import { IS_PUBLIC, PERMISSIONS, STEP_UP, USER_TYPES } from './decorators/auth.decorators';

export interface RouteInfo {
  method: string;
  path: string;
  controller: string;
  handler: string;
  public: boolean;
  permissions: string[];
  stepUp: boolean;
  userTypes: string[];
}

const METHODS: Record<number, string> = {
  [RequestMethod.GET]: 'GET',
  [RequestMethod.POST]: 'POST',
  [RequestMethod.PUT]: 'PUT',
  [RequestMethod.DELETE]: 'DELETE',
  [RequestMethod.PATCH]: 'PATCH',
  [RequestMethod.ALL]: 'ALL',
  [RequestMethod.OPTIONS]: 'OPTIONS',
  [RequestMethod.HEAD]: 'HEAD',
};
const EXCLUDED_FROM_PREFIX = new Set(['r/:code', 'sitemap.xml', 'robots.txt', 'metrics']);

const arr = (v: unknown): string[] =>
  Array.isArray(v) ? v.map(String) : v === undefined || v === '' ? [''] : [String(v)];
const join = (...parts: string[]) =>
  '/' +
  parts
    .map((p) => p.replace(/^\/+|\/+$/g, ''))
    .filter(Boolean)
    .join('/');

/** Reads the real decorator metadata off every controller. The security review and a regression test both use this. */
export function inventory(app: INestApplication): RouteInfo[] {
  const out: RouteInfo[] = [];
  const modules = app.get(ModulesContainer);
  for (const mod of modules.values()) {
    for (const wrapper of mod.controllers.values()) {
      const ctrl = wrapper.metatype as (new (...a: never[]) => object) | null;
      if (!ctrl) continue;
      const basePaths = arr(Reflect.getMetadata('path', ctrl));
      const version = Reflect.getMetadata('__version__', ctrl) as string | symbol | undefined;
      const verSeg = typeof version === 'string' ? `v${version}` : '';
      for (const name of Object.getOwnPropertyNames(ctrl.prototype)) {
        if (name === 'constructor') continue;
        const fn = ctrl.prototype[name as keyof typeof ctrl.prototype] as unknown as (
          ...a: unknown[]
        ) => unknown;
        if (typeof fn !== 'function') continue;
        const method = Reflect.getMetadata('method', fn) as number | undefined;
        if (method === undefined) continue;
        const get = <T>(key: string) =>
          (Reflect.getMetadata(key, fn) ?? Reflect.getMetadata(key, ctrl)) as T | undefined;
        for (const base of basePaths) {
          for (const sub of arr(Reflect.getMetadata('path', fn))) {
            const rel = join(base, sub).slice(1);
            const prefixed = !EXCLUDED_FROM_PREFIX.has(rel);
            out.push({
              method: METHODS[method] ?? String(method),
              path: join(prefixed ? 'api' : '', verSeg, base, sub),
              controller: ctrl.name,
              handler: name,
              public: get<boolean>(IS_PUBLIC) === true,
              permissions: get<string[]>(PERMISSIONS) ?? [],
              stepUp: get<boolean>(STEP_UP) === true,
              userTypes: get<string[]>(USER_TYPES) ?? [],
            });
          }
        }
      }
    }
  }
  return out.sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method));
}
